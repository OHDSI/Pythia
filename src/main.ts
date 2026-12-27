import { h, createApp } from 'vue'
import singleSpaVue from 'single-spa-vue'
import { createVuetify } from 'vuetify'
import App from './App.vue'

export interface AuthContext {
  user: { id?: string; username?: string; permissions?: string[] } | null
  token: string | null
  isAuthenticated: boolean
  hasPermission: (permission: string) => boolean
}

export interface MessageBus {
  send: (type: string, payload: unknown) => void
  request: <T>(type: string, payload: unknown) => Promise<T>
  subscribe: (type: string, callback: (data: unknown) => void) => () => void
}

export type Translator = (key: string, defaultValue?: string) => string

export interface PluginProps {
  hostMode?: string
  chatEndpoint?: string
  name: string
  mountParcel?: unknown
  singleSpa?: unknown
  authContext: AuthContext
  messageBus: MessageBus
  t?: Translator
  getToken?: () => Promise<string>
}

// Provide Vuetify defaults locally and reuse the host's theme.
function createParcelVuetify() {
  return createVuetify({ theme: false })
}

const vueLifecycles = singleSpaVue({
  createApp,
  appOptions: {
    render() {
      return h(App, {
        name: (this as PluginProps).name,
        hostMode: 'hostMode' in this ? (this as PluginProps).hostMode : undefined,
        chatEndpoint: 'chatEndpoint' in this ? (this as PluginProps).chatEndpoint : undefined,
        authContext: (this as PluginProps).authContext,
        messageBus: (this as PluginProps).messageBus,
        t: (this as PluginProps).t,
        getToken: (this as PluginProps).getToken,
      })
    },
  },
  handleInstance(app, props) {
    app.use(createParcelVuetify())
    app.provide('pluginProps', props)
  },
})

export const bootstrap = vueLifecycles.bootstrap
export const mount = vueLifecycles.mount
export const unmount = vueLifecycles.unmount
