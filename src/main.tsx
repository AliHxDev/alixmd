import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { installBackendFetchInterceptor } from './config/backendUrl.ts';

installBackendFetchInterceptor();

createRoot(document.getElementById('root')!).render(<App />);

