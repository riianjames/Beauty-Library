import http from 'node:http';
import {createReadStream} from 'node:fs';
import {stat, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {pipeline} from 'node:stream/promises';
import {demos} from './demo.mjs';
import {key, index, indexPath, skuField, twelve} from './twelve.mjs';

if (Boolean(key) !== Boolean(index)) throw new Error('Set both TwelveLabs variables, or neither for demo mode.');
const live = Boolean(key && index);
const root = fileURLToPath(new URL('.', import.meta.url));
const facets = {
  format: ['Tutorial','Demo','Ad','Before/after'],
  category: ['Makeup','Skincare','Haircare'],
  attribute: ['Application','Close-up','Packshot','Natural lighting','Studio'],
  sku: (process.env.BEAUTY_FEATURED_SKUS || (live ? '' : 'VR-402,SV-201,DD-014')).split(',').map(s => s.trim()).filter(Boolean),
  campaign: (process.env.BEAUTY_CAMPAIGNS || (live ? '' : 'Color in Motion,Bare Canvas,Daily Rituals')).split(',').map(s => s.trim()).filter(Boolean)
};
const attributes = new Map(facets.attribute.map(s => [s, 'visual_' + s.toLowerCase().replaceAll(' ', '_').replaceAll('-', '_')]));
const options = (process.env.TWELVELABS_SEARCH_OPTIONS || 'visual').split(',').map(s => s.trim()).filter(Boolean);
const modes = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.jpg':'image/jpeg','.mp4':'video/mp4'};

function parseEvidence(value) {
  try { const rows = JSON.parse(value || '[]'); return Array.isArray(rows) ? rows : []; }
  catch { return []; }
}

function normalize(video) {
  const sys = video.system_metadata || video.metadata || {};
  const meta = video.user_metadata || {};
  return {
    id: video._id, title: meta.display_title || sys.video_title || sys.filename || video._id,
    duration: sys.duration || 0, fps: sys.fps || null,
    thumb: video.hls?.thumbnail_urls?.[0] || '', playback: video.hls?.video_url || '',
    format: meta.format || '', category: meta.category || '', campaign: meta.campaign || '',
    skus: Array.isArray(meta.verified_skus) ? meta.verified_skus : [],
    lines: Array.isArray(meta.inferred_product_lines) ? meta.inferred_product_lines : [],
    attributes: [...attributes].filter(([,field]) => meta[field] === true).map(([label]) => label),
    evidence: parseEvidence(meta.beauty_evidence_v1), metadataVersion: meta.beauty_model || '',
    assetId: video.asset_id
  };
}

async function videoFor(id) {
  if (!/^[\w-]{1,96}$/.test(id)) fail(400,'Invalid video identifier.');
  const video = live ? normalize(await twelve(indexPath + '/indexed-assets/' + encodeURIComponent(id))) :
    demos.find(value => value.id === id);
  if (!video) fail(404,'Video not found.');
  return video;
}

function fail(status, message) { throw Object.assign(new Error(message), {status}); }

function json(res, value) {
  res.writeHead(200, {'content-type':'application/json; charset=utf-8','cache-control':'no-store'});
  res.end(JSON.stringify(value));
}

function applied(params) {
  return Object.fromEntries(['format','category','attribute','campaign','sku'].flatMap(field => {
    const value = params.get(field)?.trim();
    return value && value.length <= 100 ? [[field,value]] : [];
  }));
}

function matches(video, filters) {
  return Object.entries(filters).every(([field,value]) => {
    if (field === 'sku') return video.skus.some(sku => sku.toUpperCase() === value.toUpperCase());
    if (field === 'attribute') return video.attributes.includes(value);
    return video[field] === value;
  });
}

function searchFilter(filters) {
  const mapped = {...filters};
  delete mapped.sku;
  delete mapped.attribute;
  if (filters.attribute) {
    const field = attributes.get(filters.attribute);
    if (!field) fail(400, 'Unknown visual attribute.');
    mapped[field] = true;
  }
  if (filters.sku) mapped[skuField(filters.sku)] = true;
  return mapped;
}

async function results(params) {
  const query = (params.get('q') || '').trim();
  if (query.length > 600) fail(400,'Use a query of 600 characters or fewer.');
  const view = params.get('view') === 'video' ? 'video' : 'clip';
  const filters = applied(params);
  const token = params.get('cursor');
  if (!live) {
    const terms = query.toLowerCase().match(/[a-z0-9-]+/g)?.filter(s => s.length > 2 && !['find','show','the','with','where','and','for','video','videos','featuring','across','just','moments','which'].includes(s)) || [];
    const found = demos.filter(v => matches(v,filters)).flatMap(video =>
      video.moments.map(moment => {
        const haystack = [video.title,video.category,video.format,video.campaign,...video.skus,moment.observation].join(' ').toLowerCase();
        return {...moment, videoId: video.id, title: video.title, thumb: video.thumb, format: video.format, score: terms.filter(term => haystack.includes(term)).length};
      })).filter(row => !terms.length || row.score > 0).sort((a,b) => b.score - a.score);
    const rows = view === 'video' ? found.filter((row,i) => found.findIndex(hit => hit.videoId === row.videoId) === i)
      .map(row => ({...row,moments:found.filter(hit => hit.videoId === row.videoId)})) : found;
    return {rows: rows.map(({score,...row},i) => ({...row,rank:query ? i+1 : null})), next:null};
  }
  if (!query) {
    const page = Number(token || 1);
    if (!Number.isInteger(page) || page < 1) fail(400,'Invalid library page.');
    const data = await twelve(indexPath + '/indexed-assets?' + new URLSearchParams({page,page_limit:24}));
    const videos = (data.data || []).filter(video => !video.status || video.status === 'ready').map(normalize);
    return {
      rows: videos.filter(v => matches(v,filters)).map(v => ({
        videoId:v.id, title:v.title, thumb:v.thumb, format:v.format, start:0, end:v.duration, full:true
      })),
      next: page < (data.page_info?.total_page ?? data.page_info?.total_pages ?? (videos.length === 24 ? page + 1 : page)) ? String(page + 1) : null
    };
  }
  let data;
  if (token) {
    data = await twelve('/search/' + encodeURIComponent(token) + '?include_user_metadata=true');
  } else {
    const form = new FormData();
    for (const [field, value] of Object.entries({
      index_id:index, query_text:query, group_by:view, page_limit:'18', include_user_metadata:'true'
    })) form.append(field,value);
    for (const modality of options) form.append('search_options',modality);
    if (Object.keys(filters).length) form.append('filter',JSON.stringify(searchFilter(filters)));
    data = await twelve('/search',{method:'POST',body:form});
  }
  const rows = (Array.isArray(data.data) ? data.data : data.data ? [data.data] : []).map(result => {
    const clips = result.clips || [];
    const hit = clips[0] || result;
    return {
      videoId:result.id || result.video_id || hit.video_id, title:result.video_title || result.user_metadata?.display_title || result.metadata?.video_title ||
        result.system_metadata?.video_title || result.system_metadata?.filename || '',
      thumb:hit.thumbnail_url, rank:hit.rank || result.rank, start:hit.start, end:hit.end,
      format:(result.user_metadata || hit.user_metadata)?.format || '',
      transcript:hit.transcription,
      moments:clips.map(clip => ({start:clip.start,end:clip.end,transcript:clip.transcription}))
    };
  }).filter(row => row.videoId && Number.isFinite(row.start) && row.end > row.start);
  return {rows,next:data.page_info?.next_page_token || data.page_info?.next_token || null};
}

let activeExports = 0;
async function exportClip(res, params) {
  if (!params.has('start') || !params.has('end')) fail(400,'Set an in point and an out point.');
  const start = Number(params.get('start'));
  const end = Number(params.get('end'));
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end - start < 0.25 || end - start > 180)
    fail(400,'Choose a clip from 0.25 to 180 seconds long.');
  const video = await videoFor(params.get('id') || '');
  if (video.duration && end > video.duration + 0.02) fail(400,'The out point exceeds the video duration.');
  if (!video.playback) fail(409,'This video has no available TwelveLabs stream.');
  if (live && !video.playback.startsWith('https://')) fail(502,'The media source must use HTTPS.');
  if (activeExports >= 2) fail(429,'Two clips are rendering. Try again shortly.');
  activeExports++;
  let folder;
  try {
    folder = await mkdtemp(join(tmpdir(),'beauty-clip-'));
    const output = join(folder,'clip.mp4');
    const media = live ? video.playback : join(root,'public',video.playback);
    const remote = live ? ['-protocol_whitelist','https,tls,tcp,crypto','-rw_timeout','15000000'] : [];
    const args = ['-nostdin','-v','error',...remote,'-ss',String(start),'-i',media,'-t',String(end-start),
      '-map','0:v:0','-map','0:a:0?','-sn','-dn','-vf','scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-c:v','libx264','-preset','fast','-crf','18','-pix_fmt','yuv420p','-threads','2',
      '-c:a','aac','-b:a','192k','-ar','48000','-movflags','+faststart',output];
    await new Promise((resolve,reject) => {
      if (res.destroyed) { reject(new Error('Download canceled.')); return; }
      const child = spawn('ffmpeg',args,{stdio:'ignore'});
      const cancel = () => child.kill('SIGKILL');
      const timer = setTimeout(cancel,120000);
      res.once('close',cancel);
      child.once('error', () => reject(Object.assign(new Error('FFmpeg is required for clip exports.'),{status:503})));
      child.once('close',code => {
        clearTimeout(timer);
        res.off('close',cancel);
        if (code === 0) resolve(); else reject(Object.assign(new Error('Clip rendering failed. Verify the stream is ready and retry.'),{status:502}));
      });
    });
    const info = await stat(output);
    const name = video.title.replace(/[^a-z0-9]+/gi,'-').replace(/^-|-$/g,'').slice(0,72) || 'video';
    res.writeHead(200,{'content-type':'video/mp4','content-length':info.size,'cache-control':'no-store',
      'content-disposition':`attachment; filename="${name}-${start}s-${end}s.mp4"`});
    await pipeline(createReadStream(output),res);
  } finally {
    activeExports--;
    if (folder) await rm(folder,{recursive:true,force:true});
  }
}

async function staticFile(req,res,path) {
  const file = path === '/hls.js' ? join(root,'node_modules/hls.js/dist/hls.min.js') : join(root,'public',path === '/' ? 'index.html' : path);
  if (path !== '/' && !/^\/(?:[\w-]+\.(?:js|css)|demo\/[1-6]\.(?:jpg|mp4))$/.test(path)) fail(404,'Page not found.');
  const info = await stat(file).catch(() => fail(404,'File not found.'));
  const headers = {'content-type':modes[extname(file)],'accept-ranges':'bytes'};
  const range = req.headers.range;
  if (!range) {
    res.writeHead(200,{...headers,'content-length':info.size});
    await pipeline(createReadStream(file),res);
    return;
  }
  const parts = /^bytes=(\d*)-(\d*)$/.exec(range);
  const start = parts?.[1] ? Number(parts[1]) : parts?.[2] ? Math.max(0,info.size-Number(parts[2])) : NaN;
  const end = parts?.[1] && parts[2] ? Math.min(Number(parts[2]),info.size-1) : info.size-1;
  if (!Number.isFinite(start) || start > end || start >= info.size) {
    res.writeHead(416,{'content-range':`bytes */${info.size}`}); res.end(); return;
  }
  res.writeHead(206,{...headers,'content-range':`bytes ${start}-${end}/${info.size}`,'content-length':end-start+1});
  await pipeline(createReadStream(file,{start,end}),res);
}

http.createServer(async (req,res) => {
  res.setHeader('x-content-type-options','nosniff');
  res.setHeader('referrer-policy','no-referrer');
  try {
    if (req.method !== 'GET') fail(405,'Method not allowed.');
    const {pathname,searchParams} = new URL(req.url,'http://localhost');
    if (pathname.startsWith('/api/') && req.headers['sec-fetch-site'] === 'cross-site') fail(403,'Use the application to make this request.');
    if (pathname === '/healthz') json(res,{ok:true});
    else if (pathname === '/api/config') json(res,{mode:live?'live':'demo',facets});
    else if (pathname === '/api/results') json(res,await results(searchParams));
    else if (pathname === '/api/video') json(res,await videoFor(searchParams.get('id') || ''));
    else if (pathname === '/api/export') await exportClip(res,searchParams);
    else await staticFile(req,res,pathname);
  } catch (error) {
    if (res.headersSent || res.destroyed) { res.destroy(); return; }
    const status = error.status || (error.name === 'TimeoutError' ? 504 : 500);
    const headers = {'content-type':'application/json','cache-control':'no-store'};
    if (error.retryAfter) headers['retry-after'] = error.retryAfter;
    res.writeHead(status,headers);
    res.end(JSON.stringify({error:error.status ? error.message : status === 504 ? 'TwelveLabs timed out. Try again.' : 'Request failed.'}));
  }
}).listen(Number(process.env.PORT || 3000),process.env.HOST || '127.0.0.1',() => {
  console.log(`Beauty Library · ${live?'TwelveLabs':'Demo'} · port ${process.env.PORT || 3000}`);
});

