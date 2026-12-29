import { matchPages } from './site-match.mjs'
self.onmessage = ({data}) => {
  try { self.postMessage({matches: matchPages(...data)}) }
  catch (e) { self.postMessage({error: e.message}) }
}
