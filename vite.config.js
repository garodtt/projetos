import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    // recharts (gráficos) fica num pacote próprio de ~590 KB (175 KB gzip),
    // baixado só quando o painel/relatórios abrem.
    chunkSizeWarningLimit: 650,
    rollupOptions: {
      output: {
        // Bibliotecas em pacotes separados: o navegador guarda em cache e o
        // código do app (que muda mais) fica menor.
        manualChunks: {
          react: ['react', 'react-dom'],
          supabase: ['@supabase/supabase-js'],
          charts: ['recharts'],
        },
      },
    },
  },
});
