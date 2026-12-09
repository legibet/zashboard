<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
    <div
      ref="containerRef"
      class="min-h-0 flex-1 overflow-hidden p-1"
      :style="{ backgroundColor: xtermTheme.background }"
      @touchstart.passive="onTouchStart"
      @touchmove="onTouchMove"
    />
    <!-- Touch keyboards lack Esc/Ctrl/Tab/arrows; offer them while the terminal has focus. -->
    <TerminalSymbolBar
      v-if="active && isCoarsePointer && focused"
      :modifiers="modifiers"
      @modifier="onModifier"
      @key="onSymbolKey"
      @paste="onPaste"
    />
  </div>
</template>

<script setup lang="ts">
import { openTailscaleSSHSession, type TailscaleSSHSession } from '@/assembly/singbox-tailscale'
import TerminalSymbolBar from '@/components/tailscale/TerminalSymbolBar.vue'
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
import { useFocusWithin, useMediaQuery } from '@vueuse/core'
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
const containerRef = ref<HTMLElement | null>(null)
const { focused } = useFocusWithin(containerRef)
const isCoarsePointer = useMediaQuery('(pointer: coarse)')
const modifiers = ref<Modifiers>({ ctrl: 'off', alt: 'off' })

const xtermTheme = computed<ITheme>(() =>
  themeColorScheme.value === 'dark' ? DARK_THEME : LIGHT_THEME,
)

const textEncoder = new TextEncoder()

let terminal: Terminal | null = null
let fitAddon: FitAddon | null = null
let ssh: TailscaleSSHSession | null = null
let resizeObserver: ResizeObserver | null = null
// Set once the remote side has exited, reported an error, or the stream has ended.
let ended = false
let disposed = false
let lastModTap: { mod: ModKey; at: number } | null = null
let touchY: number | null = null
let touchAccum = 0

const sendBytes = (data: Uint8Array) => {
  if (!ssh || ended || disposed || data.length === 0) return
  ssh.input(data)
}

const sendInput = (data: string) => sendBytes(textEncoder.encode(data))

const applicationCursor = () => terminal?.modes.applicationCursorKeysMode ?? false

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
    sendInput(encodeSpecial(key.id, modifiers.value, applicationCursor()))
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
    const off: Modifiers = { ctrl: 'off', alt: 'off' }
    const arrow = encodeSpecial(lines > 0 ? 'down' : 'up', off, applicationCursor())
    sendInput(arrow.repeat(Math.abs(lines)))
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

const finish = (status: string) => {
  ended = true
  if (terminal) terminal.options.cursorBlink = false
  emit('authBannerUrl', '')
  emit('statusChange', status)
}

onMounted(() => {
  const el = containerRef.value
  if (!el) return

  const term = new Terminal({
    cursorBlink: true,
    fontSize: props.fontSize,
    fontFamily:
      'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
    theme: xtermTheme.value,
    scrollback: 5000,
  })
  terminal = term
  fitAddon = new FitAddon()
  term.loadAddon(fitAddon)
  term.open(el)
  fitTerminal()

  term.onTitleChange((title) => {
    if (!disposed) emit('titleChange', title)
  })

  term.onResize(({ cols, rows }) => {
    if (ssh && !ended && !disposed) ssh.resize(cols, rows)
  })

  term.onData((data) => {
    if (hasActiveModifier(modifiers.value) && !data.startsWith('\x1b[200~')) {
      const encoded = encodeText(data, modifiers.value)
      modifiers.value = consumeArmed(modifiers.value)
      sendInput(encoded)
      return
    }
    sendInput(data)
  })

  // Legacy (X10/normal) mouse reports arrive here as one byte per char code.
  term.onBinary((data) => {
    sendBytes(Uint8Array.from(data, (char) => char.charCodeAt(0)))
  })

  resizeObserver = new ResizeObserver(() => {
    fitTerminal()
  })
  resizeObserver.observe(el)

  emit('statusChange', t('connecting'))

  ssh = openTailscaleSSHSession(
    {
      endpointTag: props.session.endpointTag,
      peerAddress: props.session.peerAddress,
      username: props.session.username,
      terminalType: props.session.terminalType,
      columns: term.cols,
      rows: term.rows,
      hostKeys: props.session.hostKeys,
    },
    (msg) => {
      if (disposed) return
      const payload = msg.message
      // Output can trail the exit message: the server sends the two independently.
      if (ended && payload.case !== 'output') return
      switch (payload.case) {
        case 'authBanner': {
          const text = payload.value.message.replace(/\r?\n/g, '\r\n')
          term.write(text.endsWith('\r\n') ? text : `${text}\r\n`)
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
          term.write(payload.value.data)
          break
        case 'exit': {
          const { exitCode, signal, errorMessage: exitError } = payload.value
          const clean = exitCode === 0 && !signal && !exitError
          const sig = signal ? t('signalSuffix', { signal }) : ''
          const base = `${t('sessionExited', { code: exitCode })}${sig}`
          finish(clean ? t('sessionClosed') : exitError ? `${base}: ${exitError}` : base)
          emit('exit', clean)
          break
        }
        case 'error':
          finish(payload.value.message || t('streamEnded'))
          break
      }
    },
    (error) => {
      if (disposed || ended) return
      finish(error || t('streamEnded'))
    },
  )

  if (props.active) {
    nextTick(() => term.focus())
  }
})

onBeforeUnmount(() => {
  disposed = true
  resizeObserver?.disconnect()
  resizeObserver = null
  ssh?.close()
  ssh = null
  terminal?.dispose()
  terminal = null
  fitAddon = null
})
</script>
