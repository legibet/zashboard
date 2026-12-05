<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
    <div
      ref="containerRef"
      class="min-h-0 flex-1 overflow-hidden p-1"
      :style="{ backgroundColor: xtermTheme.background }"
      @touchstart.passive="onTouchStart"
      @touchmove="onTouchMove"
    />
    <TerminalSymbolBar
      v-if="active && keyboardInset > 100"
      :modifiers="modifiers"
      @modifier="onModifier"
      @key="onSymbolKey"
      @paste="onPaste"
    />
  </div>
</template>

<script setup lang="ts">
import {
  openTailscaleSSHStream,
  tailscaleSessionId,
  type TailscaleSSHStream,
} from '@/assembly/singbox-tailscale'
import TerminalSymbolBar from '@/components/tailscale/TerminalSymbolBar.vue'
import { useKeyboardInset } from '@/composables/use-keyboard-inset'
import type { SSHSessionOptions } from '@/helper/tailscale-ssh'
import {
  armModifier,
  consumeArmed,
  encodeSpecial,
  encodeText,
  hasActiveModifier,
  type ModKey,
  type Modifiers,
  type TerminalKey,
} from '@/helper/terminal-keys'
import { themeColorScheme } from '@/helper/theme'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal, type ITheme } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const DARK_THEME: ITheme = {
  background: '#0f1419',
  foreground: '#e6edf3',
  cursor: '#58a6ff',
  selectionBackground: '#264f78',
}

const LIGHT_THEME: ITheme = {
  background: '#ffffff',
  foreground: '#1f2328',
  cursor: '#0969da',
  selectionBackground: '#add6ff',
}

const DOUBLE_TAP_MS = 350
const AUTH_URL_RE = /https:\/\/[^\s<>")]+/

const props = defineProps<{
  session: SSHSessionOptions
  active: boolean
  fontSize: number
}>()

const emit = defineEmits<{
  titleChange: [title: string]
  statusChange: [status: string]
  authBannerUrl: [url: string]
  exit: [clean: boolean]
}>()

const { t } = useI18n()
const keyboardInset = useKeyboardInset()
const containerRef = ref<HTMLElement | null>(null)
const modifiers = ref<Modifiers>({ ctrl: 'off', alt: 'off' })

const xtermTheme = computed<ITheme>(() =>
  themeColorScheme.value === 'dark' ? DARK_THEME : LIGHT_THEME,
)

const textEncoder = new TextEncoder()

let terminal: Terminal | null = null
let fitAddon: FitAddon | null = null
let stream: TailscaleSSHStream | null = null
let resizeObserver: ResizeObserver | null = null
let exited = false
let disposed = false
let errorMessage = ''
let stopWatchSession: (() => void) | null = null
let lastModTap: { mod: ModKey; at: number } | null = null
let touchY: number | null = null
let touchAccum = 0

const sendInput = (data: string) => {
  if (!stream || exited || disposed || !data) return
  stream.send({
    message: {
      case: 'input',
      value: {
        data: textEncoder.encode(data),
      },
    },
  })
}

const sendResize = (columns: number, rows: number) => {
  if (!stream || exited || disposed) return
  stream.send({
    message: {
      case: 'resize',
      value: {
        columns,
        rows,
      },
    },
  })
}

const fitTerminal = () => {
  const el = containerRef.value
  if (!el || !fitAddon || el.clientWidth === 0 || el.clientHeight === 0) return
  fitAddon.fit()
}

const onModifier = (mod: ModKey) => {
  const now = Date.now()
  const doubleTap =
    lastModTap !== null &&
    lastModTap.mod === mod &&
    now - lastModTap.at < DOUBLE_TAP_MS &&
    modifiers.value[mod] === 'armed'
  lastModTap = { mod, at: now }
  modifiers.value = armModifier(modifiers.value, mod, doubleTap)
}

const onSymbolKey = (key: TerminalKey) => {
  if (key.kind === 'text') {
    sendInput(encodeText(key.char, modifiers.value))
    modifiers.value = consumeArmed(modifiers.value)
  } else if (key.kind === 'special') {
    sendInput(encodeSpecial(key.id, modifiers.value))
    modifiers.value = consumeArmed(modifiers.value)
  }
  terminal?.focus()
}

const onPaste = async () => {
  try {
    const text = await navigator.clipboard.readText()
    if (text) {
      modifiers.value = consumeArmed(modifiers.value)
      terminal?.paste(text)
    }
  } catch {
    // Clipboard access may be blocked by browser permissions.
  }
  terminal?.focus()
}

const onTouchStart = (event: TouchEvent) => {
  if (event.touches.length !== 1) {
    touchY = null
    return
  }
  touchY = event.touches[0].clientY
  touchAccum = 0
}

const onTouchMove = (event: TouchEvent) => {
  if (touchY === null || event.touches.length !== 1 || !terminal) return
  const currentY = event.touches[0].clientY
  const deltaY = touchY - currentY
  touchY = currentY
  touchAccum += deltaY

  const lineHeight = Math.max(12, Math.round(props.fontSize * 1.35))
  const lines = Math.trunc(touchAccum / lineHeight)
  if (lines === 0) return
  touchAccum -= lines * lineHeight

  if (event.cancelable) event.preventDefault()

  if (terminal.buffer.active.type === 'alternate') {
    const sequence = lines > 0 ? '\x1b[B' : '\x1b[A'
    sendInput(sequence.repeat(Math.abs(lines)))
  } else {
    terminal.scrollLines(lines)
  }
}

watch([themeColorScheme, () => props.fontSize], () => {
  if (!terminal) return
  terminal.options.theme = xtermTheme.value
  terminal.options.fontSize = props.fontSize
  nextTick(fitTerminal)
})

watch(
  () => props.active,
  (isActive) => {
    if (!isActive) return
    nextTick(() => {
      fitTerminal()
      terminal?.focus()
    })
  },
)

onMounted(() => {
  const el = containerRef.value
  if (!el) return

  terminal = new Terminal({
    cursorBlink: true,
    fontSize: props.fontSize,
    fontFamily:
      'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
    theme: xtermTheme.value,
    scrollback: 5000,
  })
  fitAddon = new FitAddon()
  terminal.loadAddon(fitAddon)
  terminal.open(el)
  fitTerminal()

  terminal.onTitleChange((title) => {
    if (!disposed) emit('titleChange', title)
  })

  terminal.onResize(({ cols, rows }) => {
    sendResize(cols, rows)
  })

  terminal.onData((data) => {
    if (hasActiveModifier(modifiers.value) && !data.startsWith('\x1b[200~')) {
      const encoded = encodeText(data, modifiers.value)
      modifiers.value = consumeArmed(modifiers.value)
      sendInput(encoded)
      return
    }
    sendInput(data)
  })

  resizeObserver = new ResizeObserver(() => {
    fitTerminal()
  })
  resizeObserver.observe(el)

  emit('statusChange', t('connecting'))

  stream = openTailscaleSSHStream({
    onMessage: (msg) => {
      if (disposed) return
      const payload = msg.message
      switch (payload.case) {
        case 'authBanner': {
          const text = payload.value.message.replace(/\r?\n/g, '\r\n')
          terminal?.write(text.endsWith('\r\n') ? text : `${text}\r\n`)
          const match = payload.value.message.match(AUTH_URL_RE)
          if (match) {
            try {
              const parsed = new URL(match[0])
              if (parsed.protocol === 'https:') {
                emit('authBannerUrl', parsed.toString())
              }
            } catch {
              // ignore invalid banner URLs
            }
          }
          break
        }
        case 'ready':
          emit('authBannerUrl', '')
          emit('statusChange', '')
          break
        case 'output':
          terminal?.write(payload.value.data)
          break
        case 'exit': {
          exited = true
          emit('authBannerUrl', '')
          const { exitCode, signal, errorMessage } = payload.value
          const clean = exitCode === 0 && !signal && !errorMessage
          const sig = signal ? t('signalSuffix', { signal }) : ''
          const base = `${t('sessionExited', { code: exitCode })}${sig}`
          const status = errorMessage ? `${base}: ${errorMessage}` : base
          emit('statusChange', clean ? t('sessionClosed') : status)
          emit('exit', clean)
          break
        }
        case 'error':
          errorMessage = payload.value.message || t('streamEnded')
          if (terminal) terminal.options.cursorBlink = false
          emit('statusChange', errorMessage)
          break
      }
    },
    onEnd: (status, error) => {
      if (terminal) terminal.options.cursorBlink = false
      if (disposed || exited || errorMessage) return
      const reason =
        error ||
        (status && status.code !== 0
          ? status.message || `grpc-status ${status.code}`
          : t('streamEnded'))
      emit('statusChange', reason)
    },
  })

  const resetForSessionChange = () => {
    if (disposed || !stream) return
    errorMessage = t('streamEnded')
    stream.close()
    stream = null
    if (terminal) terminal.options.cursorBlink = false
    emit('statusChange', errorMessage)
  }

  if (!stream) {
    emit('statusChange', t('streamEnded'))
    return
  }

  stream.send({
    message: {
      case: 'start',
      value: {
        endpointTag: props.session.endpointTag,
        peerAddress: props.session.peerAddress,
        username: props.session.username,
        terminalType: props.session.terminalType,
        columns: terminal.cols,
        rows: terminal.rows,
        hostKeys: props.session.hostKeys,
      },
    },
  })

  stopWatchSession = watch(tailscaleSessionId, resetForSessionChange)
  if (props.active) {
    nextTick(() => terminal?.focus())
  }
})

onBeforeUnmount(() => {
  disposed = true
  stopWatchSession?.()
  stopWatchSession = null
  resizeObserver?.disconnect()
  resizeObserver = null
  stream?.close()
  stream = null
  terminal?.dispose()
  terminal = null
  fitAddon = null
})
</script>
