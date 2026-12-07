import { proxyToBackend, type ProxyEnv } from '../_proxy';

export const onRequest = (context: { request: Request; env: ProxyEnv }) =>
  proxyToBackend(context.request, context.env);
