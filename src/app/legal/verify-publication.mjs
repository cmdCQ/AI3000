// 发布前闸门：node src/app/legal/verify-publication.mjs
// 仅发布负责人在实际发布日填写 publication.js 后，才应通过此校验。
import { assertLegalPublicationDate } from './publication.js';
assertLegalPublicationDate();
console.log('法律文档发布日期已填写；发布负责人仍须核对其与实际发布日一致。');
