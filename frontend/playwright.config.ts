import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  use: {
    baseURL: 'http://localhost:8091',
    channel: 'msedge',
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
  },
  webServer: {
    cwd: '..',
    command: '.venv\\Scripts\\python.exe -m backend.tests.e2e_server',
    url: 'http://localhost:8091/api/health',
    timeout: 30_000,
  },
})
