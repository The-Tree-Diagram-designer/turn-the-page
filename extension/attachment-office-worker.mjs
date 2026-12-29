import {parseOffice} from './attachment-office.mjs'
self.onmessage=({data})=>{
  try { self.postMessage(parseOffice(data)) }
  catch(e) { self.postMessage({error:/^(?:zip-[a-z]+|xml-[a-z]+|encrypted|active-content|unsafe-xml|cell-ref|empty-office|missing-part)$/.test(e.message)?e.message:'invalid-office'}) }
}
