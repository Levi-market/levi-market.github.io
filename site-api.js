const pagesApiOrigin = document.querySelector('meta[name="levi-api-origin"]')?.content;
const apiOrigin = pagesApiOrigin || location.origin;
const pdfPrefix = '/research/pdf/';

export function fetchSite(path, options) {
  const url = new URL(path, apiOrigin);
  if (url.origin !== apiOrigin) {
    return Promise.reject(new TypeError('Unexpected site API origin'));
  }
  return fetch(url, options);
}

export function isResearchPdfPath(path) {
  return typeof path === 'string' && /^\/research\/pdf\/[\w-]+\/\d{8}\/[\w-]+$/.test(path);
}

export function researchPdfLink(path) {
  if (!pagesApiOrigin || !isResearchPdfPath(path)) return path;
  return pdfPrefix + '?' + new URLSearchParams({report: path});
}
