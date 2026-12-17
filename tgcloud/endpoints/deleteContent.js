import { endpoint } from '../lib/endpoint.js';
import { deleteContent } from '../lib/content/write.js';
export default endpoint(deleteContent, { moderation: true, notify: true });
