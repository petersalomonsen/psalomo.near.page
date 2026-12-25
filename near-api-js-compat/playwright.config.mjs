import { defineConfig } from '@playwright/test';

export default defineConfig({
    testDir: 'test',
    globalSetup: './test/setup.mjs',
    fullyParallel: true,
    workers: 4,
    timeout: 45000,
    expect: { timeout: 15000 },
    forbidOnly: !!process.env.CI,
    retries: 0,
    reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
    use: { trace: 'retain-on-failure', launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] } }
});
