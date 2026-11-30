import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
export default defineConfig({root:fileURLToPath(new URL('.',import.meta.url)),plugins:[react(),tailwind()],build:{outDir:'../dist',emptyOutDir:true},server:{allowedHosts:['terminal.local'],host:process.env.SITES_MANAGED_LINUX_CONTAINER==='1'?'0.0.0.0':'127.0.0.1',port:Number(process.env.PORT||5173),strictPort:true,proxy:{'/api':{target:'http://127.0.0.1:3711',changeOrigin:true,configure(proxy){proxy.on('proxyReq',p=>p.setHeader('Origin','http://127.0.0.1:3711'));}}}}});
