import { getUrlFromBackend } from '@/helper/utils'
import { activeBackend, requestBackendCredentials } from '@/store/setup'
import axios, { AxiosError } from 'axios'
import { daeBearer, dropDaeSession, ensureDaeSession, isDaePasswordMode } from './dae-auth'

declare module 'axios' {
  interface AxiosRequestConfig {
    daeReauth?: boolean
  }
}

axios.interceptors.request.use(async (config) => {
  const backend = activeBackend.value

  if (backend) {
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

    if (
      error.status === 401 &&
      backend &&
      isDaePasswordMode(backend) &&
      config &&
      !config.daeReauth
    ) {
      const current = daeBearer(backend)

      if (!current || config.headers?.Authorization === `Bearer ${current}`) {
        dropDaeSession(backend)
      }

      try {
        await ensureDaeSession(backend)

        return await axios.request({ ...config, daeReauth: true })
      } catch (retryError) {
        if (axios.isAxiosError(retryError)) throw retryError
      }
    }

    if (error.status === 401) requestBackendCredentials()

    return Promise.reject(error)
  },
)
