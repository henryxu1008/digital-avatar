// Generated from a 2x2 solid-color bitmap, unpitched PCM silence and one
// VP8 frame of that same bitmap. No external media, codecs or network at runtime.
export const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGPUCYhiYGBgYgADAAoEANomUN55AAAAAElFTkSuQmCC','base64');
const samples=800;
export const wav=Buffer.alloc(44+samples*2);
wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(samples*2,40);
export const webm=Buffer.from('GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZ0CHFUmpZqYq17GDD0JATYCHZml4dHVyZVdBh2ZpeHR1cmVEiYhAeQAAAAAAABZUrmujrqHXgQFzxYEBg4EBhoVWX1ZQOCPjg4QX14QA4IawgQK6gQIfQ7Z1r+eBAKOqgQAAgFABAJ0BKgIAAgABQCYlAE6AKAAA/vUnXVlqIcj/oV6y++mLgAAA','base64');
