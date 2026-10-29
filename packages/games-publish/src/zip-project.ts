// Generated from packages/platform-publish/src/zip-project.ts.
import yauzl from "yauzl";

/** Read metadata only, with a bound on both declared and actual expanded size. */
export function readZipPackageJson(archive: string, name: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    yauzl.open(archive, { lazyEntries: true, validateEntrySizes: true }, (error, zip) => {
      if (error || !zip) return reject(new Error("invalid_zip"));
      let finished = false;
      const fail = (code: string) => { if (!finished) { finished = true; zip.close(); reject(new Error(code)); } };
      zip.on("error", () => fail("invalid_zip"));
      zip.on("end", () => { if (!finished) { finished = true; resolve(undefined); } });
      zip.on("entry", (entry: yauzl.Entry) => {
        if (entry.fileName !== name) { zip.readEntry(); return; }
        if (entry.uncompressedSize > 65536) return fail("package_metadata_too_large");
        zip.openReadStream(entry, (readError, stream) => {
          if (readError || !stream) return fail("invalid_zip");
          const chunks: Buffer[] = []; let bytes = 0;
          stream.on("error", () => fail("invalid_zip"));
          stream.on("data", (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes > 65536) { stream.destroy(); fail("package_metadata_too_large"); } else chunks.push(chunk);
          });
          stream.on("end", () => {
            if (finished) return;
            try {
              const pkg = JSON.parse(Buffer.concat(chunks).toString("utf8"));
              if (!pkg || typeof pkg !== "object" || Array.isArray(pkg)) return fail("invalid_package_json");
              finished = true; zip.close(); resolve(pkg);
            } catch { fail("invalid_package_json"); }
          });
        });
      });
      zip.readEntry();
    });
  });
}
