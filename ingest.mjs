import {openAsBlob} from 'node:fs';
import {basename} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {key,index,indexPath,skuField,twelve,jsonBody} from './twelve.mjs';

const [command,input,campaign, ...skuArgs] = process.argv.slice(2);
const formats = ['Tutorial','Demo','Ad','Before/after','Other'];
const categories = ['Makeup','Skincare','Haircare','Other'];
const visual = {Application:'visual_application','Close-up':'visual_close_up',Packshot:'visual_packshot',
  'Natural lighting':'visual_natural_lighting',Studio:'visual_studio'};
const videoPath = indexPath + '/indexed-assets';
const analysisVersion = 'beauty-v1';
const modelName = 'pegasus1.6';

async function ready(path) {
  for (let attempt=0;attempt<120;attempt++) {
    let value;
    try { value = await twelve(path); }
    catch (error) {
      if (error.status !== 429) throw error;
      await delay(Math.min(60000,Math.max(5000,(Number(error.retryAfter)||0)*1000)));
      continue;
    }
    if (value.status === 'ready') return value;
    if (['failed','error','canceled','cancelled'].includes(value.status)) {
      throw new Error('TwelveLabs processing stopped with status ' + value.status);
    }
    await delay(5000);
  }
  throw new Error('Processing is still pending. Resume with the ID printed above.');
}

const string = {type:'string'};
const list = items => ({type:'array',items});
const object = properties => ({type:'object',properties,required:Object.keys(properties)});
const schema = object({
  format:{type:'string',enum:formats},
  category:{type:'string',enum:categories},
  productLines:list(string),
  evidence:list(object({
    start:{type:'number'},end:{type:'number'},observation:string,verbatimText:string,
    possibleSku:string,attributes:list({type:'string',enum:Object.keys(visual)}),
    source:{type:'string',enum:['Visual','On-screen text','Spoken mention']},
    confidence:{type:'string',enum:['High','Medium','Low']}
  }))
});

async function enrich(video) {
  if (!video.asset_id) throw new Error('An underlying TwelveLabs asset ID is required for analysis.');
  const analysis = await twelve('/analyze',{method:'POST',timeout:180000,...jsonBody({
    model_name:modelName,video:{type:'asset_id',asset_id:video.asset_id},stream:false,temperature:0,
    response_format:{type:'json_schema',json_schema:schema},
    prompt:[
      'Describe this beauty marketing video using timestamped evidence with seconds relative to the beginning.',
      'Separate applying a product from holding it or showing its packaging. Include short appearances and different products.',
      'Extract legible on-screen text and clearly spoken product mentions as verbatim text. Supply possibleSku only if the code is explicit. Never invent codes.',
      'Use empty strings for unavailable verbatim text or SKU. List product lines only where their names are supported by evidence.',
      'Label confidence High for clear evidence, Medium for partial evidence, and Low for ambiguous evidence.',
      'Return up to 16 distinct observations, including multiple representative moments on longer assets.'
    ].join(' ')
  })});
  const data = JSON.parse(analysis.data);
  if (analysis.finish_reason === 'length' || !formats.includes(data.format) || !categories.includes(data.category) ||
      !Array.isArray(data.evidence) || !Array.isArray(data.productLines)) throw new Error('Incomplete or invalid structured analysis.');
  const duration = video.system_metadata?.duration || Infinity;
  const evidence = data.evidence.filter(item => item && Number.isFinite(item.start) && Number.isFinite(item.end) &&
      item.start >= 0 && item.end > item.start && item.start < duration && typeof item.observation === 'string')
    .slice(0,16).map(item => {
      const extra = [item.verbatimText && 'Quote: ' + String(item.verbatimText).slice(0,140),
        item.possibleSku && 'Candidate SKU: ' + String(item.possibleSku).slice(0,60)].filter(Boolean);
      return {
        start:item.start,end:Math.min(duration,item.end),
        observation:[item.observation.slice(0,200),...extra].join(' · '),
        source:['Visual','On-screen text','Spoken mention'].includes(item.source) ? item.source : 'Model observation',
        confidence:['High','Medium','Low'].includes(item.confidence) ? item.confidence : 'Low',
        attributes:Array.isArray(item.attributes) ? item.attributes.filter(label => Object.hasOwn(visual,label)) : []
      };
    });
  const known = video.user_metadata || {};
  const verified = [...new Set(skuArgs.length ? skuArgs.map(value => value.toUpperCase()) :
    Array.isArray(known.verified_skus) ? known.verified_skus : [])];
  const metadata = {
    display_title:known.display_title || video.system_metadata?.video_title || video.system_metadata?.filename || video._id,
    format:data.format,category:data.category,beauty_model:modelName + ' / ' + analysisVersion,
    ...Object.fromEntries(Object.entries(visual).map(([label,field]) =>
      [field,evidence.some(item => item.confidence !== 'Low' && item.attributes.includes(label))])),
    ...Object.fromEntries(Object.keys(known).filter(field => /^sku_[0-9a-f]+$/.test(field)).map(field => [field,null])),
    ...Object.fromEntries(verified.map(sku => [skuField(sku),true])),
    verified_skus:verified.length ? verified : null,
    inferred_product_lines:[...new Set(data.productLines.filter(value => typeof value === 'string' && value.trim()).map(value => value.slice(0,80)))].slice(0,12),
    beauty_evidence_v1:JSON.stringify(evidence)
  };
  if (!metadata.inferred_product_lines.length) metadata.inferred_product_lines = null;
  if (campaign && campaign !== '-') metadata.campaign = campaign;
  await twelve(videoPath + '/' + encodeURIComponent(video._id),{method:'PATCH',...jsonBody({user_metadata:metadata})});
  console.log('Enriched indexed asset ' + video._id);
}

async function indexAsset(assetId) {
  await ready('/assets/' + encodeURIComponent(assetId));
  let match;
  for (let page=1; ; page++) {
    const existing = await twelve('/assets/' + encodeURIComponent(assetId) + '/indexed-assets?' + new URLSearchParams({page,page_limit:50}));
    match = existing.data?.find(item => item.index?._id === index);
    if (match || page >= (existing.page_info?.total_page || 1)) break;
  }
  const indexed = match || await twelve(videoPath,{method:'POST',...jsonBody({
    asset_id:assetId,enable_video_stream:true,...(campaign && campaign !== '-' ? {user_metadata:{campaign}} : {})
  })});
  if (!indexed._id) throw new Error('TwelveLabs did not return an indexed asset ID.');
  console.log('Indexed asset ID ' + indexed._id);
  await enrich(await ready(videoPath + '/' + encodeURIComponent(indexed._id)));
}

try {
  if (!key || !index) throw new Error('Set both TwelveLabs variables before ingestion.');
  if (!['upload','index','enrich'].includes(command) || !input) {
    throw new Error('Usage: npm run ingest -- upload|index|enrich FILE_OR_ID [CAMPAIGN_OR_DASH] [VERIFIED_SKU...]');
  }
  if (skuArgs.some(value => !/^[a-z0-9._-]{1,40}$/i.test(value))) throw new Error('Use SKU codes of 1–40 letters, numbers, dots, underscores, or hyphens.');
  if (command === 'upload') {
    const source = await openAsBlob(input);
    if (source.size > 200_000_000) throw new Error('Use TwelveLabs multipart upload for this file, then resume with its asset ID.');
    const form = new FormData();
    form.append('file',source,basename(input));
    form.append('method','direct');
    form.append('enable_hls','true');
    const uploaded = await twelve('/assets',{method:'POST',body:form,timeout:180000});
    if (!uploaded._id) throw new Error('TwelveLabs did not return an asset ID.');
    console.log('Asset ID ' + uploaded._id);
    await indexAsset(uploaded._id);
  } else if (command === 'index') {
    await indexAsset(input);
  } else {
    await enrich(await ready(videoPath + '/' + encodeURIComponent(input)));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
