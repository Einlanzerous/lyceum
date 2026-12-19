<script setup lang="ts">
// Backend connection editor for the native shells (LYCM-300). Shown in Settings
// and as the Library's first-run prompt. Lets the user point the app at their
// Lyceum server, test reachability (GET /healthz), and save. In the web build
// the app is served by the backend same-origin, so this is never rendered.
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useServer, withScheme } from '@/api/useServer'
import { normalizeServerUrl } from '@/api/base'
import { isPlainEnter } from '@/library/keys'

const { server, switchServer, testServer, cancelAttempt } = useServer()
const auth = useAuthStore()
const router = useRouter()
const draft = ref(server.value)

type Status = { kind: 'ok' | 'error' | 'testing'; message: string }
const status = ref<Status | null>(null)

// Editing the address abandons whatever was being tried.
function onInput(): void {
  cancelAttempt()
  status.value = null
}

async function onSave(): Promise<void> {
  const url = normalizeServerUrl(withScheme(draft.value))
  if (!url) {
    status.value = { kind: 'error', message: 'Enter your server URL.' }
    return
  }
  status.value = { kind: 'testing', message: 'Contacting server…' }
  const result = await switchServer(url)
  if (!result.ok) {
    if (result.cancelled) return
    status.value = { kind: 'error', message: result.message }
    return
  }
  draft.value = server.value
  status.value = { kind: 'ok', message: result.changed ? 'Saved.' : 'Already connected there.' }
  if (!result.changed) return
  // Replacing the current route with itself would not re-run the guard, so name
  // the destination.
  await router.replace(auth.status === 'signedOut' ? '/sign-in' : '/')
}

async function onTest(): Promise<void> {
  const url = normalizeServerUrl(withScheme(draft.value))
  if (!url) {
    status.value = { kind: 'error', message: 'Enter your server URL.' }
    return
  }
  // Show what is being tried, scheme included.
  draft.value = url
  status.value = { kind: 'testing', message: 'Contacting server…' }
  const result = await testServer(url)
  if (!result) return
  status.value = { kind: result.ok ? 'ok' : 'error', message: result.message }
}

const host = computed(() => {
  try {
    return new URL(server.value).host
  } catch {
    return ''
  }
})
</script>

<template>
  <div class="conn">
    <label class="conn__label" for="server-url">Server URL</label>
    <p class="conn__hint">
      The address of your Lyceum server, e.g. <code>https://library.example.com</code>.
    </p>
    <div class="conn__row">
      <input
        id="server-url"
        v-model="draft"
        class="conn__input"
        type="url"
        inputmode="url"
        autocapitalize="off"
        autocorrect="off"
        spellcheck="false"
        autocomplete="off"
        @input="onInput"
        placeholder="https://library.example.com"
        @keydown.enter="isPlainEnter($event) && onSave()"
      />
      <button type="button" class="conn__btn conn__btn--ghost" @click="onTest">Test</button>
      <button type="button" class="conn__btn conn__btn--brass" @click="onSave">Save</button>
    </div>
    <p v-if="host && auth.status === 'signedIn'" class="conn__hint conn__now">
      Connected to {{ host }} as {{ auth.displayName }}
    </p>
    <p v-if="status" class="conn__status" :class="`conn__status--${status.kind}`" role="status">
      {{ status.message }}
    </p>
  </div>
</template>

<style scoped>
.conn {
  display: flex;
  flex-direction: column;
}
.conn__label {
  font: 600 14px var(--font-ui);
  color: var(--text);
}
.conn__hint {
  font: 400 12.5px var(--font-ui);
  color: var(--muted);
  margin: 4px 0 12px;
}
.conn__hint code {
  font-family: var(--font-mono, monospace);
  color: var(--reading);
}
.conn__now {
  margin: 10px 0 0;
  overflow-wrap: anywhere;
}
.conn__row {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.conn__input {
  flex: 1 1 220px;
  min-width: 0;
  padding: 10px 13px;
  border-radius: 9px;
  border: 1px solid var(--border-strong);
  background: var(--bg);
  color: var(--reading);
  font: 500 14px var(--font-ui);
}
.conn__input:focus {
  border-color: var(--brass);
}
.conn__btn {
  padding: 10px 16px;
  border-radius: 9px;
  font: 700 13px var(--font-ui);
  cursor: pointer;
  flex: none;
}
.conn__btn--brass {
  border: none;
  background: var(--brass);
  color: var(--on-brass);
}
.conn__btn--ghost {
  border: 1px solid var(--border-strong);
  background: transparent;
  color: var(--text);
}
.conn__status {
  margin: 11px 0 0;
  font: 600 12.5px var(--font-ui);
}
.conn__status--ok {
  color: var(--success);
}
.conn__status--error {
  color: var(--error);
}
.conn__status--testing {
  color: var(--muted);
}
</style>
