import { createApp } from "./app";

export default { fetch: createApp({ fetchFn: fetch }).fetch };
