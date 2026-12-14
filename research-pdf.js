import { isResearchPdfPath, researchPdfLink } from '/site-api.js?v=20261214-pdf';

const path = new URLSearchParams(location.search).get('report');

if (isResearchPdfPath(path)) {
  location.replace(researchPdfLink(path));
} else {
  document.querySelector('#pdf-status').textContent = '這個報告連結無效，請回到研究資料重新開啟。';
}
