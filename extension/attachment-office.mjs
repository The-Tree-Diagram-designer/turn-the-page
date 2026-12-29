import {Inflate,parser} from './vendor/attachments/office.mjs'

const MiB=1048576
const utf8=new TextDecoder('utf-8',{fatal:true})
function requireValid(ok,code='invalid-office') { if (!ok) throw Error(code) }
const crcTable=Uint32Array.from({length:256},(_,n)=>{
  for(let i=0;i<8;i++) n=n&1 ? 0xedb88320^(n>>>1) : n>>>1
  return n
})

// Only ZIP32, single disk, stored or deflated. Never materialize archive paths.
function readParts(bytes) {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length)
  const u16=i=>view.getUint16(i,true), u32=i=>view.getUint32(i,true)
  let end=bytes.length-22
  while(end>=0 && end>=bytes.length-65557 && u32(end)!==0x06054b50) end--
  requireValid(end>=0 && u32(end)===0x06054b50 && end+22+u16(end+20)===bytes.length)
  const count=u16(end+10), start=u32(end+16)
  requireValid(!u32(end+4) && u16(end+8)===count && start+u32(end+12)===end)
  requireValid(count<=512,'zip-entries')
  const parts=new Map(), names=new Set(), ranges=[]
  let pos=start,total=0
  for(let i=0;i<count;i++){
    requireValid(u32(pos)===0x02014b50)
    const flags=u16(pos+8), method=u16(pos+10), crc=u32(pos+16)
    const packed=u32(pos+20), size=u32(pos+24), n=u16(pos+28), local=u32(pos+42)
    requireValid(!(flags & 0x2041),'encrypted')
    requireValid((method===0||method===8) && n>0 && n<=1024 && !u16(pos+34))
    const name=utf8.decode(bytes.subarray(pos+46,pos+46+n))
    requireValid(!/^(?:\/|[a-z]:)|[\\\0]|(?:^|\/)\.{1,2}(?:\/|$)|%(?:2e|2f|5c|25)/i.test(name) && !names.has(name),'zip-path')
    names.add(name)
    requireValid(!/vbaProject|vbaData|macrosheets|activeX\/|EncryptedPackage|EncryptionInfo/i.test(name),'active-content')
    requireValid(u32(local)===0x04034b50 && u16(local+6)===flags && u16(local+8)===method &&
      u16(local+26)===n && utf8.decode(bytes.subarray(local+30,local+30+n))===name,'zip-header')
    const from=local+30+n+u16(local+28)
    requireValid(from+packed<=start && !ranges.some(([a,b])=>local<b && from+packed>a))
    ranges.push([local,from+packed])
    pos+=46+n+u16(pos+30)+u16(pos+32)
    total+=size
    requireValid(total<=32*MiB,'zip-size')
    const xml=/\.(xml|rels)$/i.test(name)
    requireValid(!xml || size<=4*MiB,'xml-size')
    requireValid(size<=Math.max(1024,packed*200),'zip-ratio')
    requireValid(method!==0 || packed===size)
    // Inflate in tiny chunks. Only bounded XML parts receive an output buffer.
    if(!xml) continue // Never inflate or retain media and embedded objects.
    const data=new Uint8Array(size)
    let written=0, hash=-1
    function consume(chunk) {
      requireValid(written+chunk.length<=size,'zip-size')
      data.set(chunk,written)
      for(let j=0;j<chunk.length;j++) hash=crcTable[(hash^chunk[j])&255]^(hash>>>8)
      written+=chunk.length
    }
    if(method===0) consume(bytes.subarray(from,from+packed))
    else {
      const inflater=new Inflate(consume)
      for(let at=0;at<packed;at+=4096)
        inflater.push(bytes.subarray(from+at,from+Math.min(at+4096,packed)),at+4096>=packed)
    }
    requireValid(written===size && ((hash^-1)>>>0)===crc,'zip-integrity')
    const text=utf8.decode(data)
    requireValid(!/<!\s*(?:DOCTYPE|ENTITY)|\0/i.test(text),'unsafe-xml')
    requireValid(!/macroEnabled|vbaProject|macrosheet/i.test(text) || !/(?:\.rels|\[Content_Types\]\.xml)$/i.test(name),'active-content')
    if (/^(?:word\/document\.xml|ppt\/(?:presentation\.xml|_rels\/presentation\.xml.rels|slides\/[^/]+\.xml)|xl\/(?:workbook\.xml|_rels\/workbook\.xml.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml))$/.test(name)) parts.set(name,data)
  }
  requireValid(pos===end && names.has('[Content_Types].xml'))
  return parts
}

// No DOM, network resolution or formula evaluation.
function readXml(parts,path,open,close=()=>{},text=()=>{}) {
  requireValid(parts.has(path),'missing-part')
  const sax=parser(true,{strictEntities:true})
  const stack=[]
  const local=name=>name.split(':').pop()
  sax.onopentag=node=>{
    requireValid(stack.length<96,'xml-depth')
    const tag=local(node.name)
    stack.push(tag)
    open(tag,node.attributes)
  }
  sax.onclosetag=()=>close(stack.pop())
  sax.ontext=sax.oncdata=value=>text(stack.at(-1),value)
  sax.ondoctype=sax.onsgmldeclaration=()=>{throw Error('unsafe-xml')}
  const xml=utf8.decode(parts.get(path))
  for(let i=0;i<xml.length;i+=16384) sax.write(xml.slice(i,i+16384))
  sax.close()
}

function ordered(parts,dir,name,tag,folder){
  const links=new Map(), order=[]
  readXml(parts,dir+'/_rels/'+name+'.xml.rels',(t,a)=>{
    if(t!=='Relationship'||a.TargetMode==='External') return
    const path=a.Target?.startsWith('/')?a.Target.slice(1):dir+'/'+a.Target
    if(path.startsWith(dir+'/'+folder+'/') && !path.includes('..')) links.set(a.Id,path)
  })
  readXml(parts,dir+'/'+name+'.xml',(t,a)=>{
    if(t!==tag) return
    const path=links.get(a['r:id'])
    requireValid(path && parts.has(path),'missing-part')
    requireValid(order.length<2048,'xml-size')
    order.push({path,name:a.name?.slice(0,128)})
  })
  return order
}

export function parseOffice(bytes) {
  const parts=readParts(bytes)
  const segments=[]
  let kind,chars=0,truncated=false
  function emit(locator,value){
    const text=value.trim()
    if(!text) return
    if(segments.length>=20000 || chars>=2000000) {truncated=true; return}
    const piece=text.slice(0,2000000-chars)
    truncated ||= piece.length<text.length
    chars+=piece.length
    segments.push({locator,text:piece})
  }
  if(parts.has('word/document.xml')){
    kind='docx'
    let table=0,row=0,col=0,inside=false,p=0,title=false,value=''
    readXml(parts,'word/document.xml',(t,a)=>{
      if(t==='tbl'){table++;row=0;inside=true}
      if(t==='tr'){row++;col=0}
      if(t==='tc') col++
      if(t==='p'){p++;value='';title=false}
      if(t==='pStyle') title=/^(title|heading|标题)/i.test(a['w:val']??'')
      if(t==='tab'||t==='br') value+=' '
    },t=>{
      if(t==='tbl') inside=false
      if(t==='p') emit(inside?'T'+table+' R'+row+' C'+col:(title?'H':'P')+p,value)
    },(t,v)=>{if(t==='t')value+=v})
  }else if(parts.has('ppt/presentation.xml')){
    kind='pptx'
    const slides=ordered(parts,'ppt','presentation','sldId','slides')
    truncated=slides.length>100
    for(const [i,{path}] of slides.slice(0,100).entries()){
      let value=''
      readXml(parts,path,()=>{},t=>{if(t==='p'||t==='br') value+='\n'},(t,v)=>{if(t==='t')value+=v})
      emit(String(i+1),value)
    }
  }else if(parts.has('xl/workbook.xml')){
    kind='xlsx'
    const shared=[]
    let value='',cells=0
    if(parts.has('xl/sharedStrings.xml')) readXml(parts,'xl/sharedStrings.xml',t=>{
      if(t==='si') value=''
    },t=>{if(t==='si') shared.push(value)},(t,v)=>{if(t==='t')value+=v})
    const sheets=ordered(parts,'xl','workbook','sheet','worksheets')
    const stop={}
    try {
      for(const {path,name} of sheets){
        let ref,type
        readXml(parts,path,(t,a)=>{
          if(t!=='c') return
          if(++cells>20000){truncated=true;throw stop}
          ref=a.r;type=a.t;value=''
          requireValid(/^[A-Z]{1,3}[1-9]\d{0,6}$/.test(ref),'cell-ref')
        },t=>{
          if(t==='c') emit(name+'!'+ref,type==='s'?(shared[Number(value)]??''):value)
        },(t,v)=>{if(t==='v'||t==='t') value+=v})
      }
    } catch(e){if(e!==stop)throw e}
  }else throw Error('invalid-office')
  requireValid(segments.length,'empty-office')
  return {kind,segments,truncated}
}
