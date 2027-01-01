import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './styles.css';
import './record/record.css';
import './report/ReportPage.css';
import './training/TrainingPage.css';
import './visual/VisualPanel.css';
import './account/account.css';
import './library/library.css';
import './storage/localData.css';
import './onboarding/guide.css';
ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
