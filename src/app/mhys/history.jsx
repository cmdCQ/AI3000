import React from 'react';
import { createRoot } from 'react-dom/client';
import { RecordsHistoryPage } from '../shared/RecordsHistoryPage.jsx';
import { createDivinationRecords } from '../shared/divinationRecords.js';
import './history.css';

const records = createDivinationRecords('mhys');
createRoot(document.getElementById('root')).render(
  <RecordsHistoryPage title="排盘记录" backHref="/mhys/" searchPlaceholder="搜索已加载记录…" noResultsText="已加载记录中没有匹配的卦例" loginDescription="" {...records} />
);
