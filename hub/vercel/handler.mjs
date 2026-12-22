import {getCache} from '@vercel/functions'
import {preview} from '../hub/vercel/preview.mjs'

export default async function handler(req,res){
  const url=new URL(req.url,'https://preview.invalid')
  // Vercel preserves the original request URL on some runtimes.
  if(url.pathname==='/api/preview'&&url.searchParams.has('route')){
    const path=url.searchParams.get('route')
    if(/^[a-z-]+(?:\/[a-z-]+)*$/.test(path)){
      url.searchParams.delete('route')
      req.url='/api/'+path+url.search
    }
  }
  return preview(req,res,getCache())
}
