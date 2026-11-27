// 法律文档实际发布日；发布前运行 verify-publication.mjs 校验。
export const LEGAL_EFFECTIVE_DATE = '2026-11-27';
export const LEGAL_VERSION = '1.1';

export function assertLegalPublicationDate(date = LEGAL_EFFECTIVE_DATE) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      Number.isNaN(Date.parse(date + 'T00:00:00Z')) ||
      new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date) {
    throw new Error('法律文档尚未填写真实发布日期，发布前必须确认 LEGAL_EFFECTIVE_DATE');
  }
  return date;
}

export function prepareLegalDocument(text, date = LEGAL_EFFECTIVE_DATE) {
  const status = date == null
    ? `版本 ${LEGAL_VERSION} · 待发布 · 生效日期待确认`
    : `版本 ${LEGAL_VERSION} · 生效日期：${assertLegalPublicationDate(date)}`;
  return text.replace('{{LEGAL_PUBLICATION}}', status);
}
