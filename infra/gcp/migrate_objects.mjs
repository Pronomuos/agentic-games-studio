// Run with the current API's S3 SDK and environment. JSON credentials arrive on stdin.
// Source objects are never changed or deleted. Copy checkpoints are target metadata.
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
const require=createRequire('/app/apps/platform-api/package.json');
const {S3Client,ListObjectsV2Command,GetObjectCommand,PutObjectCommand,HeadObjectCommand,CopyObjectCommand}=require('@aws-sdk/client-s3');
let input='';for await(const chunk of process.stdin)input+=chunk;
const args=JSON.parse(input),options={region:'auto',requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED',requestHandler:{connectionTimeout:10000,socketTimeout:60000}};
const source=new S3Client({...options,endpoint:`https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,credentials:{accessKeyId:process.env.R2_ACCESS_KEY_ID,secretAccessKey:process.env.R2_SECRET_ACCESS_KEY}});
const buckets=[...new Set(args.sourceBuckets??[process.env.PLATFORM_UPLOAD_BUCKET,process.env.PLATFORM_RELEASE_BUCKET])];
const objects=[];
for(const bucket of buckets){let token;do{
 const page=await source.send(new ListObjectsV2Command({Bucket:bucket,Prefix:args.prefix??undefined,ContinuationToken:token}));
 for(const object of page.Contents??[])if(object.Key)objects.push({bucket,key:object.Key,size:object.Size,etag:object.ETag});
 token=page.IsTruncated?page.NextContinuationToken:undefined;
}while(token);}
const totalBytes=objects.reduce((sum,o)=>sum+o.size,0);
if(args.action==='inventory'){console.log(JSON.stringify({objects:objects.length,bytes:totalBytes,buckets:buckets.length}));source.destroy();process.exit(0);}
if(!args.gcs?.accessKeyId||!args.gcs?.secretAccessKey||!args.gcs?.bucket)throw Error('missing_target_config');
const target=new S3Client({...options,forcePathStyle:true,endpoint:'https://storage.googleapis.com',credentials:{accessKeyId:args.gcs.accessKeyId,secretAccessKey:args.gcs.secretAccessKey}});
let next=0,copied=0,skipped=0,metadataUpdated=0,bytes=0,failure;
async function copyObject(object){
 const key=object.key;
 let existing;
 try{existing=await target.send(new HeadObjectCommand({Bucket:args.gcs.bucket,Key:key}));}
 catch(error){if(error.$metadata?.httpStatusCode!==404)throw error;}
 if(existing?.ContentLength===object.size&&existing.Metadata?.['flumen-source-etag']===object.etag.replaceAll('"','')&&/^[a-f0-9]{64}$/.test(existing.Metadata?.['flumen-verified-sha256']??'')){
  if(!existing.ContentEncoding&&existing.CacheControl?.includes('no-transform')){
   await target.send(new CopyObjectCommand({Bucket:args.gcs.bucket,Key:key,CopySource:args.gcs.bucket+'/'+key.split('/').map(encodeURIComponent).join('/'),MetadataDirective:'REPLACE',Metadata:existing.Metadata,ContentType:existing.ContentType,CacheControl:'private, no-store'}));metadataUpdated++;
  }
  skipped++;return;
 }
 if(args.afterCutover&&existing&&!existing.Metadata?.['flumen-source-etag']){skipped++;return;}
 const remote=await source.send(new GetObjectCommand({Bucket:object.bucket,Key:key,IfMatch:object.etag}));
 const hash=createHash('sha256');let seen=0;
 const meter=new Transform({transform(chunk,encoding,done){seen+=chunk.length;hash.update(chunk);done(null,chunk);}});
 const metadata={...remote.Metadata,'flumen-source-etag':object.etag.replaceAll('"','')};
 const headers={ContentType:remote.ContentType??'application/octet-stream',...(remote.ContentEncoding?{ContentEncoding:remote.ContentEncoding}:{}),CacheControl:remote.ContentEncoding?'private, no-store, no-transform':'private, no-store'};
 const uploading=target.send(new PutObjectCommand({Bucket:args.gcs.bucket,Key:key,Body:meter,ContentLength:object.size,...headers,Metadata:metadata}));
 try{await Promise.all([pipeline(remote.Body,meter),uploading]);}
 catch(error){remote.Body.destroy();meter.destroy();throw error;}
 if(seen!==object.size)throw Error('source_copy_incomplete');
 const sha256=hash.digest('hex'),verified=createHash('sha256');let targetBytes=0;
 const stored=await target.send(new GetObjectCommand({Bucket:args.gcs.bucket,Key:key}));
 for await(const chunk of stored.Body){targetBytes+=chunk.length;verified.update(chunk);}
 if(targetBytes!==seen||verified.digest('hex')!==sha256)throw Error('target_hash_mismatch');
 // Record completion only after a full target SHA-256 read. Preserve MIME/encoding.
 await target.send(new CopyObjectCommand({Bucket:args.gcs.bucket,Key:key,CopySource:args.gcs.bucket+'/'+key.split('/').map(encodeURIComponent).join('/'),MetadataDirective:'REPLACE',Metadata:{...metadata,'flumen-verified-sha256':sha256},...headers}));
 copied++;bytes+=seen;
}
async function run(){while(!failure){const object=objects[next++];if(!object)return;try{await copyObject(object);if((copied+skipped)%100===0)console.log(JSON.stringify({progress:copied+skipped,total:objects.length,copied,skipped,bytes}));}catch(error){failure=error;}}}
await Promise.all(Array.from({length:4},run));source.destroy();target.destroy();
if(failure){console.error(JSON.stringify({ok:false,error:failure.name??'migration_failed',status:failure.$metadata?.httpStatusCode,copied,skipped}));process.exit(1);}
console.log(JSON.stringify({ok:true,objects:objects.length,totalBytes,copied,skipped,verifiedBytes:bytes,metadataUpdated,sourceDeleted:false}));
