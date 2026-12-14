import { createPinia } from 'pinia';
import { createApp } from 'vue';
import App from './App.vue';
import { installFileProtocolFetch } from './wallpaper/file-fetch';
import './styles/main.css';
import './styles/panels.css';

// Wallpaper Engine serves the bundle from file:// — make local asset fetches work there
installFileProtocolFetch();

const app = createApp(App);
app.use(createPinia());
app.mount('#app');
