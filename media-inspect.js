'use strict';

const zlib = require('node:zlib');

/*
 * Audio stream inspection for chat attachments.
 *
 * A container signature alone is not enough: WebM and MP4 can hold video
 * tracks behind an audio-looking MIME type, and Ogg can multiplex Theora or
 * VP8 video with Opus audio. This module reads the container structures and
 * checks the tracks:
 *
 *   WebM     EBML Tracks -> every TrackEntry must be A_OPUS audio, no video
 *   Ogg      every logical stream's first packet must be OpusHead
 *   M4A/MP4  moov -> trak -> mdia/hdlr must be `soun`, stsd entries audio
 *   MP3      ID3v2 tag (optional) followed by valid MPEG Layer III frames
 *   WAV      RIFF/WAVE fmt and non-empty data chunks with a valid format
 *
 * No external program or npm package is needed.
 */

class MediaInspectionError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'MediaInspectionError';
    this.code = code;
  }
}

class AudioInspectionError extends MediaInspectionError {
  constructor(code, message) {
    super(code, message);
    this.name = 'AudioInspectionError';
  }
}

function badMedia(message = 'The file cannot be inspected.') {
  throw new MediaInspectionError('INVALID', message);
}

function badAudio(message = 'The audio container cannot be inspected.') {
  throw new AudioInspectionError('INVALID', message);
}

function videoTrack() {
  throw new AudioInspectionError('VIDEO_TRACK', 'The audio file contains a video track.');
}

function need(buffer, offset, length, limit = buffer.length) {
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < 0 ||
    length < 0 ||
    offset + length > limit ||
    offset + length > buffer.length
  ) {
    badAudio('The audio file is truncated or malformed.');
  }
}

function ascii(buffer, start, end) {
  return buffer.toString('latin1', start, end);
}

// ---------------------------------------------------------------------------
// WebM / Matroska (EBML)
// ---------------------------------------------------------------------------

function readEbmlId(buffer, offset, limit) {
  need(buffer, offset, 1, limit);
  const first = buffer[offset];
  if (first === 0) badAudio('Invalid EBML element id.');
  const length = Math.clz32(first) - 23;
  if (length < 1 || length > 4) badAudio('Invalid EBML element id.');
  need(buffer, offset, length, limit);
  let value = 0;
  for (let i = 0; i < length; i += 1) value = value * 256 + buffer[offset + i];
  return { value, length, next: offset + length };
}

function readEbmlSize(buffer, offset, limit) {
  need(buffer, offset, 1, limit);
  const first = buffer[offset];
  if (first === 0) badAudio('Invalid EBML element size.');
  const length = Math.clz32(first) - 23;
  if (length < 1 || length > 8) badAudio('Invalid EBML element size.');
  need(buffer, offset, length, limit);
  let value = first & (0xff >> length);
  for (let i = 1; i < length; i += 1) value = value * 256 + buffer[offset + i];
  const unknown = value === 2 ** (7 * length) - 1;
  return { value, unknown, length, next: offset + length };
}

function readUnsigned(buffer, start, end) {
  if (end - start < 1 || end - start > 8) badAudio('Invalid integer in the audio container.');
  let value = 0;
  for (let i = start; i < end; i += 1) value = value * 256 + buffer[i];
  return value;
}

function parseWebmTracks(buffer, start, end) {
  const tracks = [];
  let pos = start;
  while (pos < end) {
    const id = readEbmlId(buffer, pos, end);
    const size = readEbmlSize(buffer, id.next, end);
    if (size.unknown) badAudio('The Tracks element has an unknown size.');
    const dataStart = size.next;
    const dataEnd = dataStart + size.value;
    need(buffer, dataStart, size.value, end);
    if (id.value === 0xae) {
      // TrackEntry
      let entryPos = dataStart;
      let trackType = null;
      let codec = '';
      while (entryPos < dataEnd) {
        const childId = readEbmlId(buffer, entryPos, dataEnd);
        const childSize = readEbmlSize(buffer, childId.next, dataEnd);
        if (childSize.unknown) badAudio('A track entry has an unknown size.');
        const childStart = childSize.next;
        const childEnd = childStart + childSize.value;
        need(buffer, childStart, childSize.value, dataEnd);
        if (childId.value === 0x83) {
          trackType = readUnsigned(buffer, childStart, childEnd);
        } else if (childId.value === 0x86) {
          codec = ascii(buffer, childStart, childEnd).replace(/\0+$/, '');
        }
        entryPos = childEnd;
      }
      tracks.push({ type: trackType, codec });
    }
    pos = dataEnd;
  }
  return tracks;
}

function inspectWebmTracks(buffer, start, end) {
  const tracks = parseWebmTracks(buffer, start, end);

  if (!tracks.length) badAudio('No media tracks were found in the WebM file.');
  for (const track of tracks) {
    if (track.type === 1) videoTrack();
    if (track.type === 2) {
      if (track.codec !== 'A_OPUS') badAudio('Unsupported WebM audio codec.');
    } else if (track.type !== 2) {
      badAudio('The WebM file contains a non-audio track.');
    }
  }
  if (!tracks.some((track) => track.type === 2)) {
    badAudio('The WebM file has no audio track.');
  }
}

function inspectWebm(buffer) {
  const ebmlId = readEbmlId(buffer, 0);
  if (ebmlId.value !== 0x1a45dfa3) badAudio('Invalid EBML header.');
  const ebmlSize = readEbmlSize(buffer, ebmlId.next);
  if (ebmlSize.unknown) badAudio('The EBML header has an unknown size.');
  const ebmlEnd = ebmlSize.next + ebmlSize.value;
  need(buffer, ebmlSize.next, ebmlSize.value);

  const segmentId = readEbmlId(buffer, ebmlEnd);
  if (segmentId.value !== 0x18538067) badAudio('The WebM file has no Segment.');
  const segmentSize = readEbmlSize(buffer, segmentId.next);
  const segmentStart = segmentSize.next;
  const segmentEnd = segmentSize.unknown ? buffer.length : segmentStart + segmentSize.value;
  if (!segmentSize.unknown) need(buffer, segmentStart, segmentSize.value);

  let tracksFound = false;
  let pos = segmentStart;
  while (pos < segmentEnd) {
    const id = readEbmlId(buffer, pos, segmentEnd);
    const size = readEbmlSize(buffer, id.next, segmentEnd);
    if (size.unknown) {
      // A streaming Cluster with unknown size before Tracks means the track
      // list cannot be located reliably.
      break;
    }
    const dataStart = size.next;
    const dataEnd = dataStart + size.value;
    need(buffer, dataStart, size.value, segmentEnd);
    if (id.value === 0x1654ae6b) {
      inspectWebmTracks(buffer, dataStart, dataEnd);
      tracksFound = true;
      break;
    }
    pos = dataEnd;
  }
  if (!tracksFound) badAudio('No Tracks element was found in the WebM file.');
}

// ---------------------------------------------------------------------------
// Ogg (Opus audio only)
// ---------------------------------------------------------------------------

const OGG_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let value = i << 24;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 0x80000000 ? ((value << 1) ^ 0x04c11db7) : value << 1;
    }
    table[i] = value >>> 0;
  }
  return table;
})();

function oggChecksum(buffer, start, end, checksumOffset) {
  let crc = 0;
  for (let i = start; i < end; i += 1) {
    const byte = i >= checksumOffset && i < checksumOffset + 4 ? 0 : buffer[i];
    crc = ((crc << 8) ^ OGG_CRC_TABLE[((crc >>> 24) ^ byte) & 0xff]) >>> 0;
  }
  return crc >>> 0;
}

function oggPacketKind(packet) {
  if (packet.length >= 8 && ascii(packet, 0, 8) === 'OpusHead') return 'opus';
  if (
    (packet.length >= 7 && ascii(packet, 0, 7) === '\x80theora') ||
    (packet.length >= 5 && ascii(packet, 0, 5) === 'OVP80') ||
    (packet.length >= 7 && ascii(packet, 0, 7) === '\x80daala') ||
    (packet.length >= 5 && ascii(packet, 0, 5) === 'BBCD\0') ||
    (packet.length >= 4 && ascii(packet, 0, 4) === 'UVS ')
  ) {
    return 'video';
  }
  return 'other';
}

function validateOpusHead(packet) {
  if (packet.length < 19) badAudio('The Opus identification header is too short.');
  const version = packet[8];
  const channels = packet[9];
  if (version > 15 || channels === 0) badAudio('Invalid Opus identification header.');
}

function inspectOgg(buffer) {
  const streams = new Map();
  let pos = 0;
  let pages = 0;
  while (pos < buffer.length) {
    need(buffer, pos, 27);
    if (ascii(buffer, pos, pos + 4) !== 'OggS') badAudio('Missing Ogg page capture pattern.');
    if (buffer[pos + 4] !== 0) badAudio('Unsupported Ogg version.');
    const headerType = buffer[pos + 5];
    const serial = buffer.readUInt32LE(pos + 14);
    const sequence = buffer.readUInt32LE(pos + 18);
    const storedCrc = buffer.readUInt32LE(pos + 22);
    const segmentCount = buffer[pos + 26];
    need(buffer, pos + 27, segmentCount);
    let bodyLength = 0;
    for (let i = 0; i < segmentCount; i += 1) bodyLength += buffer[pos + 27 + i];
    const pageEnd = pos + 27 + segmentCount + bodyLength;
    need(buffer, pos, pageEnd - pos);
    if (oggChecksum(buffer, pos, pageEnd, pos + 22) !== storedCrc) {
      badAudio('The Ogg page checksum is invalid.');
    }

    let stream = streams.get(serial);
    const isBos = (headerType & 0x02) !== 0;
    if (!stream) {
      if (!isBos) badAudio('The first Ogg page is not a stream start.');
      stream = {
        identified: false,
        kind: '',
        pending: [],
        pendingLength: 0,
        expectedSequence: 0,
        bos: true
      };
      streams.set(serial, stream);
    } else if (isBos) {
      badAudio('The Ogg stream has duplicate start pages.');
    }
    if (sequence !== stream.expectedSequence) badAudio('The Ogg page sequence is invalid.');
    stream.expectedSequence += 1;

    let bodyPos = pos + 27 + segmentCount;
    for (let i = 0; i < segmentCount && !stream.identified; i += 1) {
      const length = buffer[pos + 27 + i];
      const chunk = buffer.subarray(bodyPos, bodyPos + length);
      bodyPos += length;
      stream.pending.push(chunk);
      stream.pendingLength += length;
      if (stream.pendingLength > 64 * 1024) badAudio('The Ogg header packet is too large.');
      if (length < 255) {
        const packet = Buffer.concat(stream.pending, stream.pendingLength);
        const kind = oggPacketKind(packet);
        if (kind === 'opus') {
          validateOpusHead(packet);
          stream.kind = 'opus';
        } else if (kind === 'video') {
          stream.kind = 'video';
          videoTrack();
        } else {
          stream.kind = 'other';
        }
        stream.identified = true;
      }
    }
    pos = pageEnd;
    pages += 1;
  }

  if (!pages || !streams.size) badAudio('The Ogg file has no pages.');
  for (const stream of streams.values()) {
    if (!stream.identified) badAudio('An Ogg stream has no identification header.');
    if (stream.kind === 'video') videoTrack();
    if (stream.kind !== 'opus') badAudio('The Ogg file contains a non-Opus stream.');
  }
}

// ---------------------------------------------------------------------------
// ISO BMFF / MP4 / M4A
// ---------------------------------------------------------------------------

const MP4_AUDIO_SAMPLE_ENTRIES = new Set([
  'mp4a', 'Opus', 'fLaC', 'alac', 'ac-3', 'ec-3', 'ac-4', 'mlpa',
  'dtsc', 'dtse', 'dtsh', 'dtsl', 'dtsx', 'lpcm', 'sowt', 'twos',
  'in24', 'in32', 'fl32', 'fl64', 'ulaw', 'alaw', 'samr', 'sawb',
  'mp3 ', '.mp3', 'raw ', 'NONE', 'ima4', 'MAC3', 'MAC6', 'agsm',
  'Qclp', 'QDM2', 'QDMC', 'enca'
]);

const MP4_VIDEO_SAMPLE_ENTRIES = new Set([
  'avc1', 'avc2', 'avc3', 'avc4', 'hvc1', 'hev1', 'hev2', 'vp08',
  'vp09', 'av01', 'mp4v', 'encv', 'jpeg', 'mjpa', 'mjpb', 'png ',
  's263', 'h263', 'H263', 'dvh1', 'dvhe', 'vvc1', 'vvi1'
]);

function readBoxHeader(buffer, offset, limit) {
  need(buffer, offset, 8, limit);
  let size = buffer.readUInt32BE(offset);
  const type = ascii(buffer, offset + 4, offset + 8);
  let header = 8;
  if (size === 1) {
    need(buffer, offset, 16, limit);
    const large = buffer.readBigUInt64BE(offset + 8);
    if (large > BigInt(Number.MAX_SAFE_INTEGER)) badAudio('The media box is too large.');
    size = Number(large);
    header = 16;
  } else if (size === 0) {
    size = limit - offset;
  }
  if (size < header || offset + size > limit) badAudio('The MP4 box size is invalid.');
  return {
    type,
    start: offset + header,
    end: offset + size,
    next: offset + size
  };
}

function childBoxes(buffer, start, end) {
  const boxes = [];
  let pos = start;
  while (pos < end) {
    const box = readBoxHeader(buffer, pos, end);
    boxes.push(box);
    pos = box.next;
  }
  if (pos !== end) badAudio('The MP4 box layout is malformed.');
  return boxes;
}

function firstChild(buffer, start, end, type) {
  return childBoxes(buffer, start, end).find((box) => box.type === type) || null;
}

function inspectMp4Stsd(buffer, start, end, minEntrySize = 8) {
  need(buffer, start, 8, end);
  const entryCount = buffer.readUInt32BE(start + 4);
  if (entryCount < 1) badMedia('The MP4 track has no sample entries.');
  const formats = [];
  let pos = start + 8;
  for (let i = 0; i < entryCount; i += 1) {
    need(buffer, pos, 8, end);
    const size = buffer.readUInt32BE(pos);
    if (size < minEntrySize || pos + size > end) badMedia('An MP4 sample entry is malformed.');
    const format = ascii(buffer, pos + 4, pos + 8);
    formats.push(format);
    pos += size;
  }
  if (pos !== end) badMedia('The MP4 sample table has trailing data.');
  return formats;
}

function inspectMp4Track(buffer, trak) {
  const mdia = firstChild(buffer, trak.start, trak.end, 'mdia');
  if (!mdia) badAudio('An MP4 track has no media box.');
  const mdiaChildren = childBoxes(buffer, mdia.start, mdia.end);
  const hdlr = mdiaChildren.find((box) => box.type === 'hdlr');
  const minf = mdiaChildren.find((box) => box.type === 'minf');
  if (!hdlr) badAudio('An MP4 track has no handler.');
  need(buffer, hdlr.start, 12, hdlr.end);
  const handler = ascii(buffer, hdlr.start + 8, hdlr.start + 12);
  if (handler === 'vide') videoTrack();
  if (handler !== 'soun') badAudio('The MP4 file contains a non-audio track.');
  if (!minf) badAudio('An MP4 audio track has no media information.');

  const stbl = firstChild(buffer, minf.start, minf.end, 'stbl');
  if (!stbl) badAudio('An MP4 audio track has no sample table.');
  const stsd = firstChild(buffer, stbl.start, stbl.end, 'stsd');
  if (!stsd) badAudio('An MP4 audio track has no sample description.');
  const formats = inspectMp4Stsd(buffer, stsd.start, stsd.end);
  for (const format of formats) {
    if (MP4_VIDEO_SAMPLE_ENTRIES.has(format)) videoTrack();
    if (!MP4_AUDIO_SAMPLE_ENTRIES.has(format)) {
      badAudio('The MP4 audio sample format cannot be inspected.');
    }
  }
}

function inspectMp4(buffer) {
  const top = childBoxes(buffer, 0, buffer.length);
  if (!top.length || top[0].type !== 'ftyp') badAudio('The MP4 file has no ftyp box.');
  const ftyp = top[0];
  need(buffer, ftyp.start, 8, ftyp.end);
  const brand = ascii(buffer, ftyp.start, ftyp.start + 4);
  if (!['M4A ', 'M4B ', 'mp41', 'mp42', 'isom', 'iso2', 'qt  '].includes(brand)) {
    badAudio('Unsupported MP4 brand for an audio file.');
  }
  const moov = top.find((box) => box.type === 'moov');
  if (!moov) badAudio('The MP4 file has no movie box.');
  const traks = childBoxes(buffer, moov.start, moov.end).filter((box) => box.type === 'trak');
  if (!traks.length) badAudio('The MP4 file has no tracks.');
  for (const trak of traks) inspectMp4Track(buffer, trak);
}

// ---------------------------------------------------------------------------
// MP3 (MPEG Layer III frames)
// ---------------------------------------------------------------------------

const MPEG1_LAYER3_BITRATES = [
  0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0
];
const MPEG2_LAYER3_BITRATES = [
  0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0
];
const MPEG_SAMPLE_RATES = {
  3: [44100, 48000, 32000],
  2: [22050, 24000, 16000],
  0: [11025, 12000, 8000]
};

function mpeg3FrameLength(buffer, offset, limit) {
  if (offset + 4 > limit) return 0;
  const b1 = buffer[offset];
  const b2 = buffer[offset + 1];
  if (b1 !== 0xff || (b2 & 0xe0) !== 0xe0) return 0;
  const version = (b2 >> 3) & 0x03;
  const layer = (b2 >> 1) & 0x03;
  if (version === 1 || layer !== 1) return 0; // Layer III only
  const b3 = buffer[offset + 2];
  const bitrateIndex = (b3 >> 4) & 0x0f;
  const sampleRateIndex = (b3 >> 2) & 0x03;
  if (bitrateIndex === 0 || bitrateIndex === 15 || sampleRateIndex === 3) return 0;
  const padding = (b3 >> 1) & 0x01;
  const bitrate = (version === 3 ? MPEG1_LAYER3_BITRATES : MPEG2_LAYER3_BITRATES)[bitrateIndex] * 1000;
  const sampleRate = MPEG_SAMPLE_RATES[version][sampleRateIndex];
  if (!bitrate || !sampleRate) return 0;
  const length = Math.floor(((version === 3 ? 144 : 72) * bitrate) / sampleRate) + padding;
  if (length < 4 || offset + length > limit) return 0;
  return length;
}

function isTrailingMp3Tag(buffer, offset) {
  const remaining = buffer.length - offset;
  if (remaining === 128 && ascii(buffer, offset, offset + 3) === 'TAG') return true;
  if (remaining >= 32 && ascii(buffer, offset, offset + 8) === 'APETAGEX') return true;
  return false;
}

function inspectMp3(buffer) {
  let pos = 0;
  let hasId3 = false;
  if (buffer.length >= 3 && ascii(buffer, 0, 3) === 'ID3') {
    need(buffer, 0, 10);
    const version = buffer[3];
    if (version < 2 || version > 4) badAudio('Unsupported ID3 version.');
    if ((buffer[6] & 0x80) || (buffer[7] & 0x80) || (buffer[8] & 0x80) || (buffer[9] & 0x80)) {
      badAudio('The ID3 tag size is invalid.');
    }
    const size =
      (buffer[6] << 21) | (buffer[7] << 14) | (buffer[8] << 7) | buffer[9];
    pos = 10 + size + (buffer[5] & 0x10 ? 10 : 0);
    if (pos > buffer.length) badAudio('The ID3 tag is truncated.');
    hasId3 = true;
  }
  while (pos < buffer.length && buffer[pos] === 0) pos += 1;

  let frames = 0;
  while (pos < buffer.length) {
    if (isTrailingMp3Tag(buffer, pos)) {
      pos = buffer.length;
      break;
    }
    const frameLength = mpeg3FrameLength(buffer, pos, buffer.length);
    if (!frameLength) {
      let allZero = true;
      for (let i = pos; i < buffer.length; i += 1) {
        if (buffer[i] !== 0) {
          allZero = false;
          break;
        }
      }
      if (!allZero) badAudio('Invalid MPEG audio frame.');
      pos = buffer.length;
      break;
    }
    frames += 1;
    pos += frameLength;
  }
  if (!frames) badAudio(hasId3 ? 'The MP3 file has no audio frames.' : 'Invalid MP3 file.');
}

// ---------------------------------------------------------------------------
// WAV (RIFF/WAVE PCM-style audio)
// ---------------------------------------------------------------------------

function inspectWav(buffer) {
  need(buffer, 0, 12);
  if (ascii(buffer, 0, 4) !== 'RIFF' || ascii(buffer, 8, 12) !== 'WAVE') {
    badAudio('Invalid WAV header.');
  }
  const riffSize = buffer.readUInt32LE(4);
  if (riffSize < 4 || riffSize + 8 > buffer.length) badAudio('The WAV RIFF size is invalid.');
  const riffEnd = riffSize + 8;
  let pos = 12;
  let fmt = null;
  let hasData = false;
  while (pos < riffEnd) {
    need(buffer, pos, 8, riffEnd);
    const id = ascii(buffer, pos, pos + 4);
    const size = buffer.readUInt32LE(pos + 4);
    const dataStart = pos + 8;
    const dataEnd = dataStart + size;
    if (dataEnd > riffEnd) badAudio('A WAV chunk is truncated.');
    if (id === 'fmt ') {
      if (size < 16) badAudio('The WAV format chunk is too short.');
      const format = buffer.readUInt16LE(dataStart);
      const channels = buffer.readUInt16LE(dataStart + 2);
      const sampleRate = buffer.readUInt32LE(dataStart + 4);
      const blockAlign = buffer.readUInt16LE(dataStart + 12);
      const bits = buffer.readUInt16LE(dataStart + 14);
      if (!channels || !sampleRate || !blockAlign || !bits) badAudio('Invalid WAV format values.');
      let effectiveFormat = format;
      if (format === 0xfffe) {
        if (size < 40) badAudio('The WAV extensible format chunk is too short.');
        effectiveFormat = buffer.readUInt16LE(dataStart + 24);
      }
      if (![1, 3, 6, 7].includes(effectiveFormat)) {
        badAudio('The WAV audio format is not supported.');
      }
      fmt = { format: effectiveFormat, channels, sampleRate, bits };
    } else if (id === 'data') {
      if (size < 1) badAudio('The WAV data chunk is empty.');
      hasData = true;
    }
    pos = dataEnd + (size & 1);
    if (pos > riffEnd) badAudio('The WAV chunk padding is missing.');
  }
  if (!fmt || !hasData) badAudio('The WAV file is missing audio data.');
}

// ---------------------------------------------------------------------------
// Video attachments (MP4 / WebM)
// ---------------------------------------------------------------------------

const WEBM_VIDEO_CODECS = new Set(['V_VP8', 'V_VP9', 'V_AV1']);
const WEBM_VIDEO_AUDIO_CODECS = new Set(['A_OPUS', 'A_VORBIS']);
const MP4_VIDEO_SUPPORTED = new Set([
  'avc1', 'avc2', 'avc3', 'avc4', 'hvc1', 'hev1', 'hev2', 'vp08',
  'vp09', 'av01', 'dvh1', 'dvhe', 'vvc1', 'vvi1'
]);

function inspectWebmVideo(buffer) {
  const ebmlId = readEbmlId(buffer, 0);
  if (ebmlId.value !== 0x1a45dfa3) badMedia('Invalid EBML header.');
  const ebmlSize = readEbmlSize(buffer, ebmlId.next);
  if (ebmlSize.unknown) badMedia('The EBML header has an unknown size.');
  const ebmlEnd = ebmlSize.next + ebmlSize.value;
  need(buffer, ebmlSize.next, ebmlSize.value);

  const segmentId = readEbmlId(buffer, ebmlEnd);
  if (segmentId.value !== 0x18538067) badMedia('The WebM file has no Segment.');
  const segmentSize = readEbmlSize(buffer, segmentId.next);
  const segmentStart = segmentSize.next;
  const segmentEnd = segmentSize.unknown ? buffer.length : segmentStart + segmentSize.value;
  if (!segmentSize.unknown) need(buffer, segmentStart, segmentSize.value);

  let tracks = null;
  let clusterFound = false;
  let pos = segmentStart;
  while (pos < segmentEnd) {
    const id = readEbmlId(buffer, pos, segmentEnd);
    const size = readEbmlSize(buffer, id.next, segmentEnd);
    if (id.value === 0x1f43b675) {
      // Cluster: media data is present. A streaming cluster has no size.
      clusterFound = true;
      if (size.unknown) break;
    }
    if (size.unknown) break;
    const dataStart = size.next;
    const dataEnd = dataStart + size.value;
    need(buffer, dataStart, size.value, segmentEnd);
    if (id.value === 0x1654ae6b) tracks = parseWebmTracks(buffer, dataStart, dataEnd);
    pos = dataEnd;
  }
  if (!tracks) badMedia('No Tracks element was found in the WebM file.');
  if (!tracks.length) badMedia('No media tracks were found in the WebM file.');
  if (!clusterFound) badMedia('The WebM video has no media data.');

  let videoTracks = 0;
  for (const track of tracks) {
    if (track.type === 1) {
      videoTracks += 1;
      if (!WEBM_VIDEO_CODECS.has(track.codec)) badMedia('Unsupported WebM video codec.');
    } else if (track.type === 2) {
      if (!WEBM_VIDEO_AUDIO_CODECS.has(track.codec)) badMedia('Unsupported WebM audio codec.');
    } else {
      badMedia('The WebM file contains an unsupported track.');
    }
  }
  if (!videoTracks) badMedia('The WebM file has no video track.');
}

function inspectMp4Video(buffer) {
  const top = childBoxes(buffer, 0, buffer.length);
  if (!top.length || top[0].type !== 'ftyp') badMedia('The MP4 file has no ftyp box.');
  const moov = top.find((box) => box.type === 'moov');
  if (!moov) badMedia('The MP4 file has no movie box.');
  const traks = childBoxes(buffer, moov.start, moov.end).filter((box) => box.type === 'trak');
  if (!traks.length) badMedia('The MP4 file has no tracks.');

  let videoTracks = 0;
  for (const trak of traks) {
    const mdia = firstChild(buffer, trak.start, trak.end, 'mdia');
    if (!mdia) badMedia('An MP4 track has no media box.');
    const mdiaChildren = childBoxes(buffer, mdia.start, mdia.end);
    const hdlr = mdiaChildren.find((box) => box.type === 'hdlr');
    const minf = mdiaChildren.find((box) => box.type === 'minf');
    if (!hdlr) badMedia('An MP4 track has no handler.');
    need(buffer, hdlr.start, 12, hdlr.end);
    const handler = ascii(buffer, hdlr.start + 8, hdlr.start + 12);
    if (handler === 'vide') {
      videoTracks += 1;
      if (!minf) badMedia('An MP4 video track has no media information.');
      const stbl = firstChild(buffer, minf.start, minf.end, 'stbl');
      if (!stbl) badMedia('An MP4 video track has no sample table.');
      const stsd = firstChild(buffer, stbl.start, stbl.end, 'stsd');
      if (!stsd) badMedia('An MP4 video track has no sample description.');
      const formats = inspectMp4Stsd(buffer, stsd.start, stsd.end, 86);
      if (!formats.some((format) => MP4_VIDEO_SUPPORTED.has(format))) {
        badMedia('The MP4 video codec is not supported.');
      }
    } else if (handler === 'soun') {
      inspectMp4Track(buffer, trak);
    } else {
      badMedia('The MP4 file contains an unsupported track.');
    }
  }
  if (!videoTracks) badMedia('The MP4 file has no video track.');
  if (!top.some((box) => box.type === 'mdat' && box.end > box.start)) {
    badMedia('The MP4 video has no media data.');
  }
}

function inspectVideo(buffer, mime) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) badMedia('The video file is empty.');
  const type = String(mime || '').toLowerCase();
  if (type === 'video/mp4') {
    inspectMp4Video(buffer);
  } else if (type === 'video/webm') {
    inspectWebmVideo(buffer);
  } else {
    badMedia('The video type is not supported.');
  }
  return { type };
}

// ---------------------------------------------------------------------------
// Document attachments (PDF / Word / text / ZIP)
// ---------------------------------------------------------------------------

const MAX_ZIP_UNPACKED = 32 * 1024 * 1024;
const ZIP_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let value = i;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
    }
    table[i] = value >>> 0;
  }
  return table;
})();

function zipCrc32(data) {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = (crc >>> 8) ^ ZIP_CRC_TABLE[(crc ^ data[i]) & 0xff];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function inspectPdf(buffer) {
  if (buffer.length < 32) badMedia('The PDF file is too short.');
  const head = ascii(buffer, 0, Math.min(buffer.length, 16));
  if (!/^%PDF-(1\.[0-7]|2\.[0-9])\r?\n/.test(head)) badMedia('Invalid PDF header.');
  const tailStart = Math.max(0, buffer.length - 2048);
  const tail = ascii(buffer, tailStart, buffer.length);
  if (!tail.includes('%%EOF')) badMedia('The PDF file has no end marker.');
  if (!buffer.includes(Buffer.from(' obj')) || !buffer.includes(Buffer.from('endobj'))) {
    badMedia('The PDF file has no objects.');
  }
  const startxref = tail.lastIndexOf('startxref');
  if (startxref < 0) badMedia('The PDF file has no cross-reference pointer.');
  const after = tail.slice(startxref + 'startxref'.length).trimStart();
  const offsetText = after.split(/\s+/)[0];
  if (!/^\d+$/.test(offsetText)) badMedia('The PDF cross-reference pointer is invalid.');
  const offset = Number(offsetText);
  if (!Number.isSafeInteger(offset) || offset < 8 || offset >= buffer.length) {
    badMedia('The PDF cross-reference pointer is out of range.');
  }
  let probe = offset;
  while (probe < buffer.length && (buffer[probe] === 0x20 || buffer[probe] === 0x0a || buffer[probe] === 0x0d || buffer[probe] === 0x09)) {
    probe += 1;
  }
  const target = ascii(buffer, probe, Math.min(buffer.length, probe + 16));
  if (!target.startsWith('xref') && !/^\d+\s+\d+\s+obj\b/.test(target)) {
    badMedia('The PDF cross-reference pointer does not point to a cross-reference table.');
  }
}

function readZipEntries(buffer) {
  if (buffer.length < 22) badMedia('The ZIP file is too short.');
  let eocd = -1;
  const lowest = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= lowest; i -= 1) {
    if (
      buffer.readUInt32LE(i) === 0x06054b50 &&
      i + 22 + buffer.readUInt16LE(i + 20) === buffer.length
    ) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) badMedia('The ZIP file has no end-of-directory record.');
  if (buffer.readUInt16LE(eocd + 4) !== 0 || buffer.readUInt16LE(eocd + 6) !== 0) {
    badMedia('Multi-disk ZIP files are not supported.');
  }
  const entriesOnDisk = buffer.readUInt16LE(eocd + 8);
  const entryCount = buffer.readUInt16LE(eocd + 10);
  const cdSize = buffer.readUInt32LE(eocd + 12);
  const cdOffset = buffer.readUInt32LE(eocd + 16);
  if (
    entriesOnDisk !== entryCount ||
    entryCount === 0 ||
    entryCount === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff
  ) {
    badMedia('The ZIP directory cannot be inspected.');
  }
  if (cdOffset + cdSize > eocd) badMedia('The ZIP central directory is truncated.');

  const entries = [];
  let pos = cdOffset;
  const cdEnd = cdOffset + cdSize;
  for (let i = 0; i < entryCount; i += 1) {
    need(buffer, pos, 46, cdEnd);
    if (buffer.readUInt32LE(pos) !== 0x02014b50) badMedia('A ZIP directory entry is malformed.');
    const flags = buffer.readUInt16LE(pos + 8);
    const method = buffer.readUInt16LE(pos + 10);
    const crc = buffer.readUInt32LE(pos + 16);
    const compSize = buffer.readUInt32LE(pos + 20);
    const uncompSize = buffer.readUInt32LE(pos + 24);
    const nameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const diskStart = buffer.readUInt16LE(pos + 34);
    const localOffset = buffer.readUInt32LE(pos + 42);
    if (flags & 0x0001) badMedia('Encrypted ZIP entries are not supported.');
    if (method !== 0 && method !== 8) badMedia('Unsupported ZIP compression method.');
    if (diskStart !== 0 || compSize === 0xffffffff || uncompSize === 0xffffffff || localOffset === 0xffffffff) {
      badMedia('The ZIP entry cannot be inspected.');
    }
    const nameStart = pos + 46;
    need(buffer, nameStart, nameLen + extraLen + commentLen, cdEnd);
    const name = buffer.toString('utf8', nameStart, nameStart + nameLen);
    need(buffer, localOffset, 30, buffer.length);
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) badMedia('A ZIP local header is malformed.');
    const localNameLen = buffer.readUInt16LE(localOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buffer.length) badMedia('A ZIP entry is truncated.');
    entries.push({
      name,
      method,
      crc,
      compSize,
      uncompSize,
      data: buffer.subarray(dataStart, dataEnd),
      directory: name.endsWith('/')
    });
    pos = nameStart + nameLen + extraLen + commentLen;
  }
  if (pos !== cdEnd) badMedia('The ZIP central directory has trailing data.');
  return entries;
}

function readZipEntryData(entry) {
  if (entry.directory) return Buffer.alloc(0);
  if (entry.uncompSize > MAX_ZIP_UNPACKED) badMedia('A ZIP entry is too large when unpacked.');
  if (entry.method === 0) {
    if (entry.compSize !== entry.uncompSize) badMedia('A stored ZIP entry has invalid sizes.');
    if (zipCrc32(entry.data) !== entry.crc) badMedia('A ZIP entry failed its checksum.');
    return entry.data;
  }
  let data;
  try {
    data = zlib.inflateRawSync(entry.data, { maxOutputLength: Math.max(1, entry.uncompSize) });
  } catch {
    badMedia('A ZIP entry cannot be unpacked.');
  }
  if (data.length !== entry.uncompSize || zipCrc32(data) !== entry.crc) {
    badMedia('A ZIP entry failed its checksum.');
  }
  return data;
}

function inspectZip(buffer, requireDocx) {
  const entries = readZipEntries(buffer);
  if (!entries.some((entry) => !entry.directory)) badMedia('The ZIP file is empty.');
  let unpacked = 0;
  const found = new Map();
  for (const entry of entries) {
    if (entry.directory) continue;
    const data = readZipEntryData(entry);
    unpacked += data.length;
    if (unpacked > MAX_ZIP_UNPACKED) badMedia('The ZIP file is too large when unpacked.');
    const lower = entry.name.toLowerCase();
    if (lower === '[content_types].xml' || lower === 'word/document.xml') {
      found.set(lower, data.toString('utf8'));
    }
  }
  if (requireDocx) {
    const types = found.get('[content_types].xml') || '';
    const document = found.get('word/document.xml') || '';
    if (!types || !document) badMedia('The DOCX file is missing Word document parts.');
    if (!/wordprocessingml/i.test(types) || !/<w:document[\s>]/i.test(document)) {
      badMedia('The DOCX file does not contain a Word document.');
    }
  }
}

function inspectCfbDoc(buffer) {
  if (buffer.length < 512) badMedia('The Word file is too short.');
  const ole = Buffer.from('d0cf11e0a1b11ae1', 'hex');
  if (!buffer.subarray(0, 8).equals(ole)) badMedia('Invalid Word document signature.');
  if (buffer.readUInt16LE(28) !== 0xfffe) badMedia('Invalid Word document byte order.');
  const sectorShift = buffer.readUInt16LE(30);
  const miniShift = buffer.readUInt16LE(32);
  const major = buffer.readUInt16LE(26);
  if (![9, 12].includes(sectorShift) || miniShift !== 6 || ![3, 4].includes(major)) {
    badMedia('Invalid Word document sector layout.');
  }
  const sectorSize = 2 ** sectorShift;
  if (buffer.length < sectorSize * 2) badMedia('The Word document has no sectors.');
  const maxSectors = Math.floor(buffer.length / sectorSize) - 1;
  const fatSectorCount = buffer.readUInt32LE(44);
  const firstDirSector = buffer.readUInt32LE(48);
  if (fatSectorCount < 1 || fatSectorCount > 109 || firstDirSector >= maxSectors) {
    badMedia('The Word document directory is invalid.');
  }
  const fatSectorIds = [];
  for (let i = 0; i < fatSectorCount; i += 1) {
    const id = buffer.readUInt32LE(76 + i * 4);
    if (id >= maxSectors) badMedia('A Word document FAT sector is out of range.');
    fatSectorIds.push(id);
  }
  const fat = [];
  for (const id of fatSectorIds) {
    const start = (id + 1) * sectorSize;
    for (let offset = 0; offset < sectorSize; offset += 4) fat.push(buffer.readUInt32LE(start + offset));
  }
  const endOfChain = 0xfffffffe;
  const freeSector = 0xffffffff;
  const fatSectorMark = 0xfffffffd;
  let directorySector = firstDirSector;
  const seen = new Set();
  let found = false;
  while (directorySector !== endOfChain && directorySector !== freeSector && directorySector !== fatSectorMark) {
    if (directorySector >= maxSectors || seen.has(directorySector)) badMedia('The Word document directory chain is invalid.');
    seen.add(directorySector);
    const start = (directorySector + 1) * sectorSize;
    for (let offset = 0; offset + 128 <= sectorSize; offset += 128) {
      const entry = start + offset;
      const type = buffer[entry + 66];
      const nameLen = buffer.readUInt16LE(entry + 64);
      if (!type || type === 0 || nameLen < 2 || nameLen > 64 || nameLen % 2 !== 0) continue;
      const name = buffer.toString('utf16le', entry, entry + nameLen - 2);
      if (type === 2 && name === 'WordDocument') {
        const streamSize = buffer.readUInt32LE(entry + 120);
        const streamStart = buffer.readUInt32LE(entry + 116);
        if (streamSize < 1 || streamStart === endOfChain || streamStart === freeSector) {
          badMedia('The Word document stream is empty.');
        }
        found = true;
      }
    }
    const next = fat[directorySector];
    if (next === undefined) badMedia('The Word document directory chain is missing.');
    directorySector = next;
  }
  if (!found) badMedia('The file does not contain a Word document stream.');
}

function decodePlainText(buffer) {
  let text;
  try {
    if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
      text = new TextDecoder('utf-16le', { fatal: true }).decode(buffer.subarray(2));
    } else if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
      text = new TextDecoder('utf-16be', { fatal: true }).decode(buffer.subarray(2));
    } else {
      const start = buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf ? 3 : 0;
      text = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(start));
    }
  } catch {
    badMedia('The text file is not valid UTF-8 or UTF-16 text.');
  }
  if (!text.length) badMedia('The text file is empty.');
  for (const char of text) {
    const code = char.codePointAt(0);
    if (code === 0 || (code < 0x20 && ![0x09, 0x0a, 0x0c, 0x0d].includes(code))) {
      badMedia('The text file contains binary control characters.');
    }
  }
}

function looksLikeBinary(buffer) {
  const startsWith = (value) => buffer.length >= value.length && buffer.subarray(0, value.length).equals(value);
  if (startsWith(Buffer.from('%PDF-'))) return true;
  if (startsWith(Buffer.from('PK\x03\x04'))) return true;
  if (startsWith(Buffer.from('d0cf11e0a1b11ae1', 'hex'))) return true;
  if (startsWith(Buffer.from([0xff, 0xd8, 0xff]))) return true;
  if (startsWith(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return true;
  if (startsWith(Buffer.from('GIF87a')) || startsWith(Buffer.from('GIF89a'))) return true;
  if (startsWith(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return true;
  if (startsWith(Buffer.from('OggS'))) return true;
  if (startsWith(Buffer.from('RIFF'))) return true;
  if (startsWith(Buffer.from('ID3'))) return true;
  if (startsWith(Buffer.from('fLaC'))) return true;
  if (startsWith(Buffer.from([0x1f, 0x8b]))) return true;
  if (buffer.length >= 8 && buffer.toString('latin1', 4, 8) === 'ftyp') return true;
  return false;
}

function inspectDocument(buffer, mime) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) badMedia('The document is empty.');
  const type = String(mime || '').toLowerCase();
  if (type === 'application/pdf') {
    inspectPdf(buffer);
  } else if (type === 'application/msword') {
    inspectCfbDoc(buffer);
  } else if (type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    inspectZip(buffer, true);
  } else if (type === 'application/zip') {
    inspectZip(buffer, false);
  } else if (type === 'text/plain') {
    if (looksLikeBinary(buffer)) badMedia('The file contains binary data, not plain text.');
    decodePlainText(buffer);
  } else {
    badMedia('The document type is not supported.');
  }
  return { type };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

function inspectAudio(buffer, mime) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) badAudio('The audio file is empty.');
  const type = String(mime || '').toLowerCase();
  if (type === 'audio/webm') {
    inspectWebm(buffer);
  } else if (type === 'audio/ogg') {
    inspectOgg(buffer);
  } else if (type === 'audio/mp4' || type === 'audio/x-m4a') {
    inspectMp4(buffer);
  } else if (type === 'audio/mpeg') {
    inspectMp3(buffer);
  } else if (type === 'audio/wav' || type === 'audio/x-wav' || type === 'audio/wave') {
    inspectWav(buffer);
  } else {
    badAudio('The audio type is not supported.');
  }
  return { codec: type === 'audio/webm' || type === 'audio/ogg' ? 'opus' : type };
}

module.exports = {
  AudioInspectionError,
  MediaInspectionError,
  inspectAudio,
  inspectDocument,
  inspectVideo
};
