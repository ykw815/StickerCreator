// Firefox's MediaRecorder writes WebM without Cues (a seek index) and only adds a keyframe every
// several seconds. In such a file, Firefox's player often treats a seek past the last keyframe as the
// end of the video and fires `ended`. Adding Cues avoids that.
// See https://bugzilla.mozilla.org/show_bug.cgi?id=1283464

const ID_EBML = 0x1a45dfa3
const ID_SEGMENT = 0x18538067
const ID_SEEK_HEAD = 0x114d9b74
const ID_CLUSTER = 0x1f43b675
const ID_CUES = 0x1c53bb6b
const ID_TIMECODE = 0xe7
const ID_SIMPLE_BLOCK = 0xa3

const UNKNOWN_SIZE = -1

interface Element { id: number; size: number; data: number }

function readElement(b: Uint8Array, pos: number): Element {
  const idLen = Math.clz32(b[pos]!) - 23
  if (idLen > 4) throw new Error('Invalid EBML ID')
  let id = 0
  for (let i = 0; i < idLen; i++) id = id * 256 + b[pos + i]!

  const sizePos = pos + idLen
  const sizeLen = Math.clz32(b[sizePos]!) - 23
  if (sizeLen > 8) throw new Error('Invalid EBML size')
  const mask = 0xff >> sizeLen
  let size = b[sizePos]! & mask
  let unknown = size === mask
  for (let i = 1; i < sizeLen; i++) {
    const byte = b[sizePos + i]!
    size = size * 256 + byte
    if (byte !== 0xff) unknown = false
  }
  return { id, size: unknown ? UNKNOWN_SIZE : size, data: sizePos + sizeLen }
}

// Fixed 4-byte size and 8-byte integers keep the length of Cues independent of the values in it.
function element(id: number[], body: number[]): number[] {
  const n = body.length
  return [...id, 0x10 | (n >>> 24), (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff, ...body]
}

function uint64(v: number): number[] {
  const out: number[] = []
  for (let i = 7; i >= 0; i--) out.push(Math.floor(v / 256 ** i) % 256)
  return out
}

interface Cue { time: number; track: number; cluster: number }

function buildCues(cues: Cue[], clusterShift: number): number[] {
  return element([0x1c, 0x53, 0xbb, 0x6b], cues.flatMap(c =>
    element([0xbb], [
      ...element([0xb3], uint64(c.time)),
      ...element([0xb7], [
        ...element([0xf7], [c.track]),
        ...element([0xf1], uint64(c.cluster + clusterShift)),
      ]),
    ]),
  ))
}

/** Returns a copy of the WebM with Cues inserted, or null if the layout is not one we can safely edit. */
export function addSeekIndex(b: Uint8Array): Uint8Array<ArrayBuffer> | null {
  const header = readElement(b, 0)
  if (header.id !== ID_EBML) return null
  const segment = readElement(b, header.data + header.size)
  // A live recording has an unknown Segment size, so inserting bytes needs no size to be patched.
  if (segment.id !== ID_SEGMENT || segment.size !== UNKNOWN_SIZE) return null

  const cues: Cue[] = []
  let firstCluster = -1
  let cluster = -1
  let clusterTime = 0
  let pos = segment.data

  // Clusters are stepped into rather than over, because their sizes are usually unknown too.
  while (pos < b.length) {
    const el = readElement(b, pos)
    if (el.id === ID_CLUSTER) {
      if (firstCluster < 0) firstCluster = pos
      cluster = pos
      pos = el.data
      continue
    }
    if (el.id === ID_CUES || el.size === UNKNOWN_SIZE) return null
    // Entries in a SeekHead would point to the wrong place after the insertion.
    if (el.id === ID_SEEK_HEAD && el.size > 0) return null

    if (el.id === ID_TIMECODE) {
      clusterTime = 0
      for (let i = 0; i < el.size; i++) clusterTime = clusterTime * 256 + b[el.data + i]!
    } else if (el.id === ID_SIMPLE_BLOCK && cluster >= 0) {
      const track = b[el.data]! & 0x7f
      const relTime = ((b[el.data + 1]! << 8 | b[el.data + 2]!) << 16) >> 16
      const isKeyframe = (b[el.data + 3]! & 0x80) !== 0
      if (isKeyframe && cues[cues.length - 1]?.cluster !== cluster - segment.data) {
        cues.push({ time: clusterTime + relTime, track, cluster: cluster - segment.data })
      }
    }
    pos = el.data + el.size
  }
  if (cues.length === 0) return null

  const bytes = buildCues(cues, buildCues(cues, 0).length)
  const out = new Uint8Array(b.length + bytes.length)
  out.set(b.subarray(0, firstCluster))
  out.set(bytes, firstCluster)
  out.set(b.subarray(firstCluster), firstCluster + bytes.length)
  return out
}

/** Makes a Firefox screen recording seekable. Other browsers get the recording back untouched. */
export async function makeRecordingSeekable(recording: Blob): Promise<Blob> {
  if (!navigator.userAgent.includes('Firefox/')) return recording
  try {
    const fixed = addSeekIndex(new Uint8Array(await recording.arrayBuffer()))
    return fixed ? new Blob([fixed], { type: recording.type }) : recording
  } catch (e) {
    console.warn('Could not add a seek index to the recording', e)
    return recording
  }
}
