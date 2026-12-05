import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import './visual-overrides.css';

createRoot(document.getElementById('root')!).render(<App />);
