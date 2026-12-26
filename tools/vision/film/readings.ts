/**
 * Reads the drawn pictures of films with the real reader and keeps what it says, so that the watcher can be tried on it again
 * and again without the pictures.
 * Run: node tools/vision/film/readings.ts <folder of films> [film ...]   writes <folder>/real-<film>.json, which readGlances reads
 * Pictures that are not drawn yet are null. After it, what the reader found and named right in all of them together.
 */
import {existsSync, writeFileSync} from 'node:fs';
import {filmsIn, loadTruth} from './glances.ts';
import {compare, loadReader, newReading, printReading, readPictures} from './judge.ts';

const [folder, ...only] = process.argv.slice(2);
if (!folder) throw new Error('Say where the films are');
const eyes = await loadReader(undefined);
if (!eyes) throw new Error('There is no reader: src/camera/reader.ts and public/reader');
const reading = newReading();
for (const film of only.length > 0 ? only : filmsIn(folder).filter(name => existsSync(`${folder}/${name}/pictures`))) {
  const truth = loadTruth(folder, film);
  const glances = await readPictures(folder, truth, eyes, 1);
  const read = glances.filter(glance => glance !== null);
  if (read.length === 0) continue;
  glances.forEach((glance, index) => { if (glance) compare(reading, truth.pictures[index]!, glance); });
  writeFileSync(`${folder}/real-${film}.json`, JSON.stringify(glances, (_, value: unknown) =>
    value instanceof Float32Array ? Array.from(value, entry => Number(entry.toFixed(4))) : value));
  console.log(`${film}: ${read.length} of ${truth.pictures.length} pictures, ${(read.reduce((sum, own) => sum + own.sightings.length, 0) / read.length).toFixed(1)} tiles each`);
}
printReading(reading);
