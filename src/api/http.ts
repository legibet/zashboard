import { getUrlFromBackend } from '@/helper/utils'
import { activeBackend, requestBackendCredentials } from '@/store/setup'
import axios, { AxiosError } from 'axios'
import { daeBearer, dropDaeSession, ensureDaeSession, isDaePasswordMode } from './dae-auth'

declare module 'axios' {
  interface AxiosRequestConfig {
    daeReauth?: boolean
    backendUuid?: string
  }
}

axios.interceptors.request.use(async (config) => {
  const backend = activeBackend.value

  if (backend) {
    config.backendUuid = backend.uuid
    config.baseURL = getUrlFromBackend(backend)

    const token = isDaePasswordMode(backend)
      ? await ensureDaeSession(backend).catch(() => '')
      : backend.password

    if (token) {
      config.headers['Authorization'] = 'Bearer ' + token
    } else {
      delete config.headers['Authorization']
    }
  }
  return config
})

axios.interceptors.response.use(
  null,
  async (
    error: AxiosError<{
      message: string
    }>,
  ) => {
    const backend = activeBackend.value
    const config = error.config
    const originUuid = config?.backendUuid

    if (error.status !== 401 || !config || !originUuid || !backend || backend.uuid !== originUuid) {
      return Promise.reject(error)
    }

    if (isDaePasswordMode(backend) && !config.daeReauth) {
      const current = daeBearer(backend)

      if (!current || config.headers?.Authorization === `Bearer ${current}`) {
        dropDaeSession(backend)
      }

      try {
        await ensureDaeSession(backend)

        if (activeBackend.value?.uuid !== originUuid) {
          return Promise.reject(error)
        }

        return await axios.request({ ...config, daeReauth: true })
      } catch (retryError) {
        if (axios.isAxiosError(retryError)) throw retryError
      }
    }

    requestBackendCredentials(originUuid)

    return Promise.reject(error)
  },
)
