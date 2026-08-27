import config from '../config.js';
import { createMemoryStore } from './memory-store.js';
import { createPgStore } from './pg-store.js';

// Single shared store instance, chosen once at boot.
const store = config.mock.database ? createMemoryStore() : createPgStore();

export default store;
