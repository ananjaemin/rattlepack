'use strict';
const fs = require('node:fs');
const {spawn} = require('node:child_process');
const {run,binary} = require('../graph/native.cjs');

// What a build knows about an input. If one path has several kinds, the last one
// in this list applies. src/inputs.rt reads the first three.
const kinds = {directory:0,file:1,listing:2,other:3,generated:4,config:5};
const width = 48, head = 24;

// The inode, size and times of a path, in the order of a record.
function stamp(file) {
  let stat;
  try { stat = fs.statSync(file,{bigint:true,throwIfNoEntry:false}); }
  catch (error) { if (error.code==='ENOTDIR') return undefined; throw error; }
  return stat && [stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs];
}

// What the resolver saw in a directory, from src/inputs.rt: a digest for each stem
// it looked for. Null if two listings disagree.
function merge(names,more) {
  if (names===more) return names;
  const parse = text=>new Map(text.split('/').flatMap((stem,i,all)=>i%2 ? [] : [[stem,all[i+1]]]));
  const stems = parse(names);
  for (const [stem,digest] of parse(more)) {
    if (stems.has(stem) && stems.get(stem)!==digest) return null;
    stems.set(stem,digest);
  }
  return Array.from(stems,entry=>entry.join('/')).join('/');
}

// Whether it found none of them.
const empty = names=>names.split('/').every((text,i)=>i%2===0 || text==='1');

// Rows of fixed size, then the paths and what is in the listings, so that the
// native check has little to parse. A row starts with the stamp, which is zero for
// an absent path.
class Table {
  constructor(files = [], rows = Buffer.alloc(0), paths = Buffer.alloc(0), lists = Buffer.alloc(0)) {
    Object.assign(this,{files,rows,paths,lists});
  }
  static decode(data) {
    const count = Number(data.readBigUInt64LE(8));
    const start = head+count*width, end = start+Number(data.readBigUInt64LE(16));
    const paths = data.subarray(start,end);
    return new Table(paths.toString('utf8',0,paths.length-1).split('\0'),data.subarray(head,start),paths,data.subarray(end));
  }
  encode() {
    const top = Buffer.alloc(head);
    top.writeBigUInt64LE(BigInt(head+this.rows.length+this.paths.length+this.lists.length),0);
    top.writeBigUInt64LE(BigInt(this.files.length),8);
    top.writeBigUInt64LE(BigInt(this.paths.length),16);
    return Buffer.concat([top,this.rows,this.paths,this.lists]);
  }
  row(file) {
    this.index ??= new Map(this.files.map((file,i)=>[file,i]));
    return this.index.get(file);
  }
  stamp(row) { return [0,8,16,24].map(at=>this.rows.readBigUInt64LE(row*width+at)); }
  kind(row) { return this.rows.readUInt32LE(row*width+40); }
  names(row) {
    const start = this.rows.readUInt32LE(row*width+36);
    return this.lists.toString('utf8',start,this.lists.indexOf(0,start));
  }
  // A copy with other stamps, kinds or names for some rows, and with more rows.
  update(changes,added) {
    const rows = Buffer.alloc(this.rows.length+added.length*width);
    this.rows.copy(rows);
    const lists = [this.lists];
    let end = this.lists.length;
    const write = (row,{stamp,names,kind})=>{
      const at = row*width;
      for (let i=0;stamp && i<4;i++) rows.writeBigUInt64LE(stamp[i],at+i*8);
      if (names!==undefined) {
        lists.push(Buffer.from(names+'\0'));
        rows.writeUInt32LE(end,at+36);
        end += lists.at(-1).length;
      }
      if (kind!==undefined) rows.writeUInt32LE(kind,at+40);
    };
    for (const [row,change] of changes) write(row,change);
    let offset = this.paths.length;
    added.forEach((item,i)=>{
      const row = this.files.length+i;
      write(row,item);
      rows.writeUInt32LE(offset,row*width+32);
      offset += Buffer.byteLength(item.file)+1;
    });
    const files = added.map(item=>item.file);
    return new Table([...this.files,...files],rows,
      Buffer.concat([this.paths,Buffer.from(files.map(file=>file+'\0').join(''))]),Buffer.concat(lists));
  }
}

function parse(text) {
  return text.split('\n').slice(0,-1).map(line=>{
    const [row,same,...stamp] = line.split(' ');
    return {row:Number(row),same:same==='1',stamp:stamp.map(BigInt)};
  });
}

// The rows that no longer match the disk. A table in a file is checked while the
// caller loads the rest of that file.
function check(table) {
  if (typeof table !== 'number') return parse(run(['check'],table.encode(),64*1024*1024));
  return new Promise((resolve,reject)=>{
    const child = spawn(binary,['check'],{stdio:[table,'pipe','inherit']});
    const parts = [];
    child.stdout.on('data',data=>parts.push(data));
    child.once('error',reject);
    child.once('close',status=>{
      if (status===0) resolve(parse(Buffer.concat(parts).toString()));
      else reject(Error('Native check failed'));
    });
  });
}

module.exports = {kinds,stamp,merge,empty,Table,check};
