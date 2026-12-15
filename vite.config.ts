import { defineConfig } from 'vite';
export default defineConfig({
  server:{proxy:{'/api':{target:'http://localhost:8787'},'/health':{target:'http://localhost:8787'}}},
  build:{sourcemap:false}
});
