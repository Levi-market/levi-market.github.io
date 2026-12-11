import { fetchSite, isResearchPdfPath } from '/site-api.js';

const status = document.querySelector('#pdf-status');
const download = document.querySelector('#pdf-download');
const frame = document.querySelector('#pdf-document');
const path = new URLSearchParams(location.search).get('report');

try {
  if (!isResearchPdfPath(path)) throw new Error('Invalid research PDF path');
  const response = await fetchSite(path, {signal: AbortSignal.timeout(30000)});
  if (!response.ok || response.headers.get('Content-Type')?.split(';')[0] !== 'application/pdf') {
    throw new Error('PDF unavailable');
  }
  const filename = response.headers.get('Content-Disposition')?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  const url = URL.createObjectURL(await response.blob());
  download.href = frame.src = url;
  download.download = filename ? decodeURIComponent(filename) : '研究報告.pdf';
  download.hidden = frame.hidden = false;
  status.hidden = true;
} catch {
  status.textContent = '暫時無法開啟 PDF，請回到研究資料重試。';
}
