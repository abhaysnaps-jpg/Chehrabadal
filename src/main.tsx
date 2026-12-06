import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// MediaPipe/TFLite WASM routes C++ LOG(INFO) stderr lines through console.error.
// Downgrade benign INFO lines to console.debug while preserving all real errors.
const originalConsoleError = console.error.bind(console);
console.error = (...args: unknown[]) => {
  const first = args[0];
  if (
    typeof first === 'string' &&
    (first.startsWith('INFO:') || first.includes('Created TensorFlow Lite XNNPACK delegate'))
  ) {
    console.debug(...args);
    return;
  }
  originalConsoleError(...args);
};

createRoot(document.getElementById('root')!).render(<App />);
