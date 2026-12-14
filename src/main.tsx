import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { LandingIntro } from './components/LandingIntro';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LandingIntro><App /></LandingIntro>
  </StrictMode>,
);
