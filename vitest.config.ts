import { defineConfig } from 'vitest/config';
export default defineConfig({test:{include:['server/**/*.test.ts','src/**/*.test.ts'],pool:'forks',maxWorkers:2}});
