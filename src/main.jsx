import '@fontsource-variable/bricolage-grotesque/standard.css';
import './styles.css';
import { createRoot } from 'react-dom/client';
import { App } from './app.jsx';
import { start, toast } from './store.js';

createRoot(document.getElementById('root')).render(<App />);
start().catch((e) => toast(e.message, { error: true }));
