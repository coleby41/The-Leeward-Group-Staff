const { createClient } = require('@supabase/supabase-js');
const sharp = require('sharp');
const heicConvert = require('heic-convert');

const BUCKETS = ['project-photos'];
const MAX_WIDTH = 1600;
const QUALITY = 80;
const MIN_SIZE = 600 * 1024;

const APPLY = process.argv.includes('--apply');
const limitArg = process.argv.find(a => a.startsWith('--limit='));
const LIMIT = limitArg ? parseInt(limitArg.split('=')[1], 10) : Infinity;

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

const kb = bytes => `${Math.round(bytes / 1024)} KB`;

async function listAll(bucket, prefix = '') {
  const files = [];
  let offset = 0;
  while (true) {
    const { data, error } = await supabase.storage.from(bucket).list(prefix, { limit: 1000, offset });
    if (error) throw error;
    for (const item of data) {
      const path = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.id === null) files.push(...await listAll(bucket, path));
      else files.push({ path, size: item.metadata?.size || 0 });
    }
    if (data.length < 1000) break;
    offset += 1000;
  }
  return files;
}

function encode(img, ext) {
  if (ext === 'png') return { buf: img.png({ compressionLevel: 9 }), type: 'image/png' };
  if (ext === 'webp') return { buf: img.webp({ quality: QUALITY }), type: 'image/webp' };
  return { buf: img.jpeg({ quality: QUALITY, mozjpeg: true }), type: 'image/jpeg' };
}

async function run() {
  console.log(APPLY ? 'APPLY MODE: files will be overwritten\n' : 'DRY RUN: nothing will change\n');
  let before = 0, after = 0, done = 0, heicCount = 0;

  for (const bucket of BUCKETS) {
    const files = await listAll(bucket);
    console.log(`${bucket}: ${files.length} files found`);

    for (const f of files) {
      if (done >= LIMIT) break;

      const ext = f.path.split('.').pop().toLowerCase();
      const isHeic = ['heic', 'heif'].includes(ext);
      if (!isHeic && !['jpg', 'jpeg', 'png', 'webp'].includes(ext)) continue;
      if (!isHeic && f.size < MIN_SIZE) continue;

      try {
        const { data, error } = await supabase.storage.from(bucket).download(f.path);
        if (error) throw error;
        const input = Buffer.from(await data.arrayBuffer());

        let output, type;
        if (isHeic) {
          const jpeg = Buffer.from(await heicConvert({ buffer: input, format: 'JPEG', quality: 1 }));
          output = await sharp(jpeg)
            .resize({ width: MAX_WIDTH, withoutEnlargement: true })
            .jpeg({ quality: QUALITY, mozjpeg: true })
            .toBuffer();
          type = 'image/jpeg';
          heicCount++;
        } else {
          const img = sharp(input).rotate().resize({ width: MAX_WIDTH, withoutEnlargement: true }).withMetadata();
          const enc = encode(img, ext);
          output = await enc.buf.toBuffer();
          type = enc.type;
          if (output.length >= input.length) continue;
        }

        before += input.length;
        after += output.length;
        done++;
        console.log(`${APPLY ? 'Resized' : 'Would resize'} ${bucket}/${f.path}: ${kb(input.length)} → ${kb(output.length)}`);

        if (APPLY) {
          const { error: upErr } = await supabase.storage
            .from(bucket)
            .upload(f.path, output, { upsert: true, contentType: type });
          if (upErr) throw upErr;
        }
      } catch (err) {
        console.log(`FAILED ${bucket}/${f.path}: ${err.message}`);
      }
    }
  }

  console.log(`\n${done} photos ${APPLY ? 'resized' : 'would be resized'}`);
  console.log(`${(before / 1024 / 1024).toFixed(1)} MB → ${(after / 1024 / 1024).toFixed(1)} MB` +
    ` (saves ${((before - after) / 1024 / 1024).toFixed(1)} MB)`);
  if (heicCount) console.log(`${heicCount} of those were HEIC → JPEG`);
}

run().catch(err => { console.error(err); process.exit(1); });