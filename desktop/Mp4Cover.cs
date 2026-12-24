using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Threading;

// Reads just enough of an MP4 to show it on the shelf: its length, and one compressed key frame
// that the page decodes itself. Starting a player for this costs half a second per video; the
// reads take a few milliseconds. Anything unusual returns null and goes to the bundled decoder.
internal sealed class Mp4Cover {
    internal double Seconds;
    internal string Codec;
    internal byte[] Config,Key;
    internal int Width,Height;
    const int MaxIndex=64<<20,MaxKey=16<<20,MaxTop=64,PartWindow=16<<20;
    struct Box{internal string Type;internal long Start,Body,End;}
    // The index of a film, read piece by piece as it is looked at: that of a long one is many megabytes,
    // nearly all of it about other moments.
    sealed class Sheet{
        const int Shift=17,Mask=(1<<Shift)-1;
        readonly byte[] whole;readonly byte[][] parts;readonly FileStream file;readonly long origin;readonly CancellationToken cancel;
        internal readonly int Length;
        internal Sheet(byte[] whole){this.whole=whole;Length=whole.Length;}
        internal Sheet(FileStream file,long origin,int length,CancellationToken cancel){this.file=file;this.origin=origin;this.cancel=cancel;Length=length;parts=new byte[(length>>Shift)+1][];}
        internal byte this[long at]{get{return whole!=null?whole[at]:(parts[at>>Shift]??Read((int)(at>>Shift)))[at&Mask];}}
        byte[] Read(int part){long at=(long)part<<Shift;return parts[part]=Bytes(file,origin+at,(int)Math.Min(1<<Shift,Length-at),cancel);}
    }
    sealed class Unreadable:Exception{}

    internal static bool Supports(string file){string e=Path.GetExtension(file).ToLowerInvariant();return e==".mp4"||e==".m4v"||e==".mov";}
    // Windows would read on past the end of every piece; on a spinning disk that costs a quarter of the time.
    static FileStream Open(string file){return new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete,4096,FileOptions.RandomAccess);}
    static bool Broken(Exception e){return e is Unreadable||e is IndexOutOfRangeException||e is OverflowException||e is ArgumentException||e is DivideByZeroException;}

    // 0 when the file does not say, or when what it says cannot be trusted.
    internal static double Length(string file,CancellationToken cancel){
        if(!Supports(file))return 0;
        try{using(var s=Open(file)){
            Box index;if(!FindIndex(s,cancel,out index))return 0;
            // Recordings written in parts have a tiny index, so a large one belongs to an ordinary file
            // and starts with its length.
            var b=new Sheet(s,index.Body,(int)Math.Min(MaxIndex,index.End-index.Body),cancel);Box found;
            if(b.Length<=65536&&Child(b,new Box{Body=0,End=b.Length},"mvex",out found)){Parts parts=FindParts(b);return parts==null?0:parts.Length(s,index.End,cancel);}
            double seconds=Name(b,4)=="mvhd"?MovieSeconds(b,8):0;
            // The header can count an empty stretch that players skip. The first track gives it away.
            for(int i=8;i+40<Math.Min(65536,b.Length);i++)if(b[i]=='m'&&b[i+1]=='d'&&b[i+2]=='h'&&b[i+3]=='d'){
                if(Math.Abs(MovieSeconds(b,i+4)-seconds)<=1||index.End-index.Body>MaxIndex)break;
                return PlayedSeconds(b,seconds);
            }
            return seconds;
        }}catch(Exception e){if(Broken(e))return 0;throw;}
    }

    // Where the frames that may serve as the cover lie, best first; read them with Fetch.
    struct Spot{internal long Offset;internal int Size;}
    readonly List<Spot> spots=new List<Spot>();
    internal long Offset{get{return spots.Count>0?spots[0].Offset:0;}}
    internal static Mp4Cover Read(string file,CancellationToken cancel){Mp4Cover cover=Find(file,cancel);return cover!=null&&cover.Fetch(file,cancel)?cover:null;}
    internal bool Fetch(string file,CancellationToken cancel){
        if(Key!=null)return true;
        try{using(var s=Open(file))foreach(Spot spot in spots){
            byte[] data=Bytes(s,spot.Offset,spot.Size,cancel);if(StartsClean(data)){Key=data;return true;}
        }}catch(Exception e){if(!Broken(e))throw;}
        return false;
    }
    // Everything but the frame itself, so that many files can be looked up first and their frames
    // then read in the order they lie on the disk.
    internal static Mp4Cover Find(string file,CancellationToken cancel){
        if(!Supports(file))return null;
        try{using(var s=Open(file)){
            Box index;if(!FindIndex(s,cancel,out index)||index.End-index.Start>MaxIndex)return null;
            var b=new Sheet(s,index.Body,(int)(index.End-index.Body),cancel);
            Box all=new Box{Body=0,End=b.Length},found;
            var cover=new Mp4Cover();
            // Only a small index can belong to a recording written in parts; in a large one the search
            // alone would go past everything.
            if(b.Length<=1<<20&&Child(b,all,"mvex",out found)){
                Parts parts=FindParts(b);
                return parts!=null&&cover.Dimensions(b,parts.Track,parts.Entry)&&(cover.Seconds=parts.Length(s,index.End,cancel))>0&&parts.Picture(s,cover,cancel)?cover:null;
            }
            if(!Child(b,all,"mvhd",out found)||(cover.Seconds=PlayedSeconds(b,MovieSeconds(b,(int)found.Body)))<=0)return null;
            foreach(Box track in Children(b,all)){
                Box media,handler;
                if(track.Type!="trak"||!Child(b,track,"mdia",out media)||!Child(b,media,"hdlr",out handler)||Name(b,handler.Body+8)!="vide")continue;
                // Trimmed film: its own clock no longer says which frame is shown at a given moment.
                if(!Child(b,media,"mdhd",out found)||MovieSeconds(b,(int)found.Body)>cover.Seconds+1)return null;
                return cover.Picture(s,b,track,media,cancel)?cover:null;
            }
            return null;
        }}catch(Exception e){if(Broken(e))return null;throw;}
    }

    // True for files cut into many parts with a complete index: visiting every part while opening
    // takes seconds on a spinning disk and tells the player nothing new.
    internal static bool InManyParts(string file,CancellationToken cancel){
        if(!Supports(file))return false;
        try{using(var s=Open(file)){
            Box index;long at=0;int parts=0;
            if(!FindIndex(s,cancel,out index))return false;
            for(at=index.Body;at+8<=index.End;){if(++parts>200)return false;cancel.ThrowIfCancellationRequested();Box box=Header(s,at,index.End);if(box.Type=="mvex")return false;at=box.End;}
            parts=0;
            at=index.End;
            for(int i=0;i<8&&at+8<=s.Length;i++){Box box=Header(s,at,s.Length);if(box.Type=="moof")return false;if(box.Type=="mdat"&&++parts>=3)return true;at=box.End;cancel.ThrowIfCancellationRequested();}
            return false;
        }}catch(OperationCanceledException){return false;}catch(IOException){return false;}catch(UnauthorizedAccessException){return false;}catch(Exception e){if(Broken(e))return false;throw;}
    }

    // Reads what a player asks for when it opens the file at this moment, so that by then it comes from
    // memory: the start of the file, its index wherever that lies, and the first seconds of film.
    // share: how far into the file that moment lies, for files whose index is not understood here.
    internal static void Warm(string file,double seconds,double share,Action breathe,CancellationToken cancel){
        const int Film=4<<20,Sound=512<<10;
        using(var s=Open(file)){
            if(Supports(file))try{
                Skim(s,0,64<<10,breathe,cancel);
                Box index;if(!FindIndex(s,cancel,out index)||index.End-index.Start>MaxIndex)return;
                var b=new Sheet(Bytes(s,index.Body,(int)(index.End-index.Body),cancel));breathe();
                long read=0,left=12<<20;var places=FilmAt(b,seconds<.5?0:seconds);
                // Written in parts, or cut into them: the film is not where a table says, so take what comes first.
                if(places.Count==0)places.Add(new Spot{Offset=index.Start<Film?index.End:0,Size=Film});
                foreach(Spot place in places){
                    long to=place.Offset+(place.Size>0?Film:Sound),from=Math.Max(read,place.Offset);
                    if(from<to){long some=Math.Min(left,to-from);left-=some;Skim(s,from,some,breathe,cancel);}read=Math.Max(read,to);
                }
                return;
            }catch(Exception e){if(!Broken(e))throw;}
            Skim(s,0,Film,breathe,cancel);
            Skim(s,Math.Max(0,s.Length-(1<<20)),1<<20,breathe,cancel);
            if(seconds>.5&&share>0&&share<1)Skim(s,Math.Max(0,(long)(s.Length*share)-(1<<20)),Film,breathe,cancel);
        }
    }
    [ThreadStatic] static byte[] scrap;
    static void Skim(FileStream s,long at,long count,Action breathe,CancellationToken cancel){
        if(scrap==null)scrap=new byte[1<<20];
        for(s.Position=at;count>0;){cancel.ThrowIfCancellationRequested();int n=s.Read(scrap,0,(int)Math.Min(scrap.Length,count));if(n<=0)return;count-=n;breathe();}
    }
    // Where the picture and the sound for this moment lie, in the order they are stored. Size 0: sound.
    static List<Spot> FilmAt(Sheet b,double seconds){
        var places=new List<Spot>();Box all=new Box{Body=0,End=b.Length},media,handler,info,table,times,chunks,sizes,offsets,sync;
        foreach(Box track in Children(b,all)){
            if(track.Type!="trak"||!Child(b,track,"mdia",out media)||!Child(b,media,"hdlr",out handler)||!Child(b,media,"mdhd",out times))continue;
            string kind=Name(b,handler.Body+8);if(kind!="vide"&&kind!="soun")continue;
            double rate=U32(b,(int)times.Body+(b[times.Body]==1?20:12));bool wide=false;
            if(!Child(b,media,"minf",out info)||!Child(b,info,"stbl",out table)||!Child(b,table,"stts",out times)||!Child(b,table,"stsc",out chunks)||!Child(b,table,"stsz",out sizes))continue;
            if(!Child(b,table,"stco",out offsets)){if(!Child(b,table,"co64",out offsets))continue;wide=true;}
            long total=U32(b,(int)sizes.Body+8);if(total<1)continue;
            long sample=FrameAt(b,times,(long)(seconds*rate),total),offset;int size;
            if(kind=="vide"&&Child(b,table,"stss",out sync)){long keys=Count(b,sync,4);if(keys<1)continue;sample=(long)U32(b,(int)(sync.Body+8+KeyBefore(b,sync,keys,sample)*4))-1;}
            if(sample>=0&&sample<total&&Locate(b,sample,total,chunks,sizes,offsets,wide,out offset,out size))places.Add(new Spot{Offset=offset,Size=kind=="vide"?Math.Max(1,size):0});
        }
        places.Sort((x,y)=>x.Offset.CompareTo(y.Offset));return places;
    }
    // The frame shown at a moment, by the track's own clock.
    static long FrameAt(Sheet b,Box times,long wanted,long total){
        long frame=0,clock=0,runs=Count(b,times,8);
        for(long i=0;i<runs;i++){
            int o=(int)(times.Body+8+i*8);long n=U32(b,o),step=U32(b,o+4);
            if(step>0&&clock+n*step>wanted){frame+=(wanted-clock)/step;break;}
            clock+=n*step;frame+=n;
        }
        return Math.Max(0,Math.Min(total-1,frame));
    }
    // Which key frame is the last one up to this frame.
    static long KeyBefore(Sheet b,Box sync,long keys,long frame){
        long low=0,high=keys-1;while(low<high){long mid=(low+high+1)/2;if(U32(b,(int)(sync.Body+8+mid*4))-1<=frame)low=mid;else high=mid-1;}
        return low;
    }

    bool Picture(FileStream s,Sheet b,Box track,Box media,CancellationToken cancel){
        Box info,table,entry,times,chunks,sizes,offsets,sync;
        if(!Child(b,media,"minf",out info)||!Child(b,info,"stbl",out table)||!Child(b,table,"stsd",out entry)||!Child(b,media,"mdhd",out times))return false;
        int scale=(int)times.Body+(b[times.Body]==1?20:12);double rate=U32(b,scale);if(rate<=0)return false;
        if(!Dimensions(b,track,entry))return false;
        if(!Child(b,table,"stts",out times)||!Child(b,table,"stsc",out chunks)||!Child(b,table,"stsz",out sizes))return false;
        bool wide=false;if(!Child(b,table,"stco",out offsets)){if(!Child(b,table,"co64",out offsets))return false;wide=true;}

        long total=U32(b,(int)sizes.Body+8);if(total<1)return false;
        long frame=FrameAt(b,times,(long)(Seconds*.05*rate),total),keys=0,at=0;bool every=!Child(b,table,"stss",out sync);
        if(!every){keys=Count(b,sync,4);if(keys<1)return false;at=KeyBefore(b,sync,keys,frame);}
        // Some files list frames that cannot be decoded on their own; a neighbour usually can.
        foreach(int move in new[]{0,1,-1}){
            cancel.ThrowIfCancellationRequested();
            if(every&&move!=0||at+move<0||!every&&at+move>=keys)continue;
            long sample=every?frame:(long)U32(b,(int)(sync.Body+8+(at+move)*4))-1;
            if(sample<0||sample>=total)continue;
            long offset;int size;if(!Locate(b,sample,total,chunks,sizes,offsets,wide,out offset,out size))return false;
            if(size<16||size>MaxKey||offset<8||offset+size>s.Length)break;
            spots.Add(new Spot{Offset=offset,Size=size});
        }
        return spots.Count>0;
    }
    // What the picture is and how large it is shown.
    bool Dimensions(Sheet b,Box track,Box entry){
        Box head;if(!Child(b,track,"tkhd",out head))return false;
        // Turned or mirrored pictures are left to the decoder that already handles them.
        int matrix=(int)head.Body+(b[head.Body]==1?52:40);
        if(U32(b,matrix)!=0x10000||U32(b,matrix+4)!=0||U32(b,matrix+12)!=0||U32(b,matrix+16)!=0x10000)return false;
        if(U32(b,(int)entry.Body+4)!=1||!Describe(b,(int)entry.Body+8,(int)entry.End))return false;
        double shownWide=U32(b,matrix+36)/65536.0,shownHigh=U32(b,matrix+40)/65536.0;
        if(shownWide>=16&&shownHigh>=16&&shownWide<=16384&&shownHigh<=16384){Width=(int)Math.Round(shownWide);Height=(int)Math.Round(shownHigh);}
        return Width>=16&&Height>=16&&Width<=16384&&Height<=16384;
    }

    // Recordings written in parts carry no overall index. Each part says where it belongs in time, so
    // reading the last one gives the length and one near the start gives the picture; walking through
    // all of them, as a player does, takes seconds.
    sealed class Parts{
        internal Box Track,Entry;internal uint Id,Rate,Step,Size;
        internal double Length(FileStream s,long first,CancellationToken cancel){
            // A recording cut out of a running broadcast starts its clock where the broadcast was.
            long begin=0;byte[] a=Bytes(s,first,(int)Math.Min(262144,s.Length-first),cancel);
            for(int at=0;(at=After(a,at))>=0;at++){long start,ticks,offset;int size;if(Part(new Sheet(a),at,first,out start,out ticks,out offset,out size)){begin=start;break;}}
            long from=Math.Max(0,s.Length-PartWindow);byte[] b=Bytes(s,from,(int)(s.Length-from),cancel);
            for(int at=b.Length-8;(at=Before(b,at))>=0;at--){
                long start,ticks,offset;int size;
                if(!Part(new Sheet(b),at,from,out start,out ticks,out offset,out size)||start+ticks<=0)continue;
                double seconds=(start+ticks-begin)/(double)Rate;return seconds<360000?seconds:0;
            }
            return 0;
        }
        internal bool Picture(FileStream s,Mp4Cover cover,CancellationToken cancel){
            foreach(long from in new[]{(long)(s.Length*.05),0}){
                byte[] b=Bytes(s,from,(int)Math.Min(PartWindow,s.Length-from),cancel);
                for(int at=0,tries=0;tries<4&&(at=After(b,at))>=0;at++){
                    long start,ticks,offset;int size;
                    if(!Part(new Sheet(b),at,from,out start,out ticks,out offset,out size))continue;
                    tries++;
                    if(size<16||size>MaxKey||offset<8||offset+size>s.Length)continue;
                    byte[] data=Bytes(s,offset,size,cancel);
                    if(cover.StartsClean(data)){cover.Key=data;return true;}
                }
            }
            return false;
        }
        static bool Named(byte[] b,int at){return b[at+4]=='m'&&b[at+5]=='o'&&b[at+6]=='o'&&b[at+7]=='f';}
        static int Before(byte[] b,int at){for(;at>=0;at--)if(Named(b,at))return at;return -1;}
        static int After(byte[] b,int at){for(;at+8<=b.Length;at++)if(Named(b,at))return at;return -1;}
        // origin: where the buffer lies in the file. offset: where the first frame of this part lies.
        bool Part(Sheet b,int at,long origin,out long start,out long ticks,out long offset,out int size){
            start=ticks=0;offset=-1;size=0;
            try{
                Box part=Parse(b,at,at,b.Length,Math.Min(16,b.Length-at));
                foreach(Box traf in Children(b,part)){
                    Box head,time,run;if(traf.Type!="traf"||!Child(b,traf,"tfhd",out head)||U32(b,(int)head.Body+4)!=Id)continue;
                    if(!Child(b,traf,"tfdt",out time)||!Child(b,traf,"trun",out run))return false;
                    start=b[time.Body]==1?U64(b,(int)time.Body+4):U32(b,(int)time.Body+4);
                    uint flags=U32(b,(int)head.Body)&0xFFFFFF,step=Step,each=Size;int o=(int)head.Body+8;
                    long basis=origin+at;if((flags&1)!=0){basis=U64(b,o);o+=8;}
                    if((flags&2)!=0)o+=4;if((flags&8)!=0){step=U32(b,o);o+=4;}if((flags&16)!=0)each=U32(b,o);
                    bool first=true;
                    foreach(Box box in Children(b,traf)){
                        if(box.Type!="trun")continue;
                        uint has=U32(b,(int)box.Body)&0xFFFFFF;long n=U32(b,(int)box.Body+4);o=(int)box.Body+8;
                        long move=0;if((has&1)!=0){move=(int)U32(b,o);o+=4;}if((has&4)!=0)o+=4;
                        int entry=((has&0x100)!=0?4:0)+((has&0x200)!=0?4:0)+((has&0x400)!=0?4:0)+((has&0x800)!=0?4:0);
                        if(o+n*entry>box.End||n<1)return false;
                        if(first){if((has&1)==0)return false;first=false;offset=basis+move;size=(int)Math.Min(Int32.MaxValue,(has&0x200)!=0?U32(b,o+((has&0x100)!=0?4:0)):each);}
                        if((has&0x100)!=0)for(long i=0;i<n;i++)ticks+=U32(b,(int)(o+i*entry));else ticks+=n*step;
                    }
                    return true;
                }
            }catch(Exception e){if(!Broken(e))throw;}
            return false;
        }
    }
    static Parts FindParts(Sheet b){
        Box all=new Box{Body=0,End=b.Length},media,handler,info,table,entry,times,extra;
        foreach(Box track in Children(b,all)){
            if(track.Type!="trak"||!Child(b,track,"mdia",out media)||!Child(b,media,"hdlr",out handler)||Name(b,handler.Body+8)!="vide")continue;
            Box head;if(!Child(b,track,"tkhd",out head)||!Child(b,media,"mdhd",out times)||!Child(b,media,"minf",out info)||!Child(b,info,"stbl",out table)||!Child(b,table,"stsd",out entry))return null;
            var parts=new Parts{Track=track,Entry=entry,Id=U32(b,(int)head.Body+(b[head.Body]==1?20:12)),Rate=U32(b,(int)times.Body+(b[times.Body]==1?20:12))};
            if(parts.Rate==0||!Child(b,all,"mvex",out extra))return null;
            foreach(Box box in Children(b,extra))if(box.Type=="trex"&&U32(b,(int)box.Body+4)==parts.Id){parts.Step=U32(b,(int)box.Body+12);parts.Size=U32(b,(int)box.Body+16);}
            return parts;
        }
        return null;
    }
    static bool Locate(Sheet b,long sample,long total,Box chunks,Box sizes,Box offsets,bool wide,out long offset,out int size){
        offset=0;size=0;long all=Count(b,offsets,wide?8:4),runs=Count(b,chunks,12),left=sample,chunk=-1;
        for(long i=0;i<runs;i++){
            int o=(int)(chunks.Body+8+i*12);long first=U32(b,o),per=U32(b,o+4),next=i+1<runs?U32(b,o+12):all+1;
            if(first<1||per<1||next<first||U32(b,o+8)!=1)return false;
            if(left<(next-first)*per){chunk=first-1+left/per;left%=per;break;}
            left-=(next-first)*per;
        }
        if(chunk<0||chunk>=all)return false;
        int place=(int)(offsets.Body+8+chunk*(wide?8:4));offset=wide?U64(b,place):U32(b,place);
        long same=U32(b,(int)sizes.Body+4);if(same==0&&sizes.Body+12+total*4>sizes.End)return false;
        if(same!=0)offset+=same*left;else for(long i=sample-left;i<sample;i++)offset+=U32(b,(int)(sizes.Body+12+i*4));
        long length=same!=0?same:U32(b,(int)(sizes.Body+12+sample*4));if(length>MaxKey)return false;
        size=(int)length;return true;
    }
    static readonly byte[] Levels={9,10,11,12,13,20,21,22,30,31,32,40,41,42,50,51,52,60,61,62};
    bool Describe(Sheet b,int at,int end){
        long size=U32(b,at);string type=Name(b,at+4);if(size<86||at+size>end)return false;
        Width=U16(b,at+32);Height=U16(b,at+34);
        Box entry=new Box{Body=at+86,End=at+size},box;
        if(type=="avc1"){
            if(!Child(b,entry,"avcC",out box)||box.End-box.Body<7)return false;
            if(box.End-box.Body>65536)return false;Config=Slice(b,box);
            // Some encoders write a level that does not exist; the decoder only wants to know it is not too high.
            Codec="avc1."+Hex(Config[1])+Hex(Config[2])+Hex(Array.IndexOf(Levels,Config[3])<0?(byte)52:Config[3]);return true;
        }
        if(type=="hvc1"||type=="hev1"){
            if(!Child(b,entry,"hvcC",out box)||box.End-box.Body<23)return false;
            if(box.End-box.Body>65536)return false;Config=Slice(b,box);uint flags=U32(new Sheet(Config),2),turned=0;for(int i=0;i<32;i++)if((flags>>i&1)!=0)turned|=1u<<(31-i);
            var text=new StringBuilder(type+".");int space=Config[1]>>6;if(space>0)text.Append((char)('A'+space-1));
            text.Append(Config[1]&31).Append('.').Append(turned.ToString("X")).Append('.').Append((Config[1]&32)!=0?'H':'L').Append(Config[12]);
            int last=11;while(last>=6&&Config[last]==0)last--;for(int i=6;i<=last;i++)text.Append('.').Append(Config[i].ToString("X"));
            Codec=text.ToString();return true;
        }
        return false;
    }
    // The frame must be one the decoder can start from.
    bool StartsClean(byte[] data){
        bool newer=Codec[0]=='h';int prefix=(Config[newer?21:4]&3)+1;long at=0;
        while(at+prefix<data.Length){
            long size=0;for(int i=0;i<prefix;i++)size=size<<8|data[at+i];
            at+=prefix;if(size<1||at+size>data.Length)return false;
            int kind=newer?data[at]>>1&63:data[at]&31;
            if(newer?kind>=16&&kind<=21:kind==5)return true;
            if(newer?kind<16:kind>=1&&kind<5)return false;
            at+=size;
        }
        return false;
    }

    static bool FindIndex(FileStream s,CancellationToken cancel,out Box index){
        long at=0,end=s.Length;index=new Box();
        for(int i=0;i<MaxTop&&at+8<=end;i++){
            cancel.ThrowIfCancellationRequested();
            Box box=Header(s,at,end);if(box.Type=="moov"){index=box;return true;}
            at=box.End;
        }
        return false;
    }
    static Box Header(FileStream s,long at,long end){
        byte[] h=new byte[16];s.Position=at;int got=0,n;while(got<16&&(n=s.Read(h,got,16-got))>0)got+=n;
        if(got<8)throw new Unreadable();
        return Parse(new Sheet(h),0,at,end,got);
    }
    static Box Parse(Sheet b,int o,long at,long end,int have){
        long size=U32(b,o);int header=8;
        if(size==1){if(have<16)throw new Unreadable();size=U64(b,o+8);header=16;}else if(size==0)size=end-at;
        if(size<header||size>end-at)throw new Unreadable();
        return new Box{Type=Name(b,o+4),Start=at,Body=at+header,End=at+size};
    }
    static IEnumerable<Box> Children(Sheet b,Box parent){
        long at=parent.Body;
        while(at+8<=parent.End){Box box=Parse(b,(int)at,at,parent.End,(int)Math.Min(16,parent.End-at));yield return box;at=box.End;}
    }
    static bool Child(Sheet b,Box parent,string type,out Box found){
        // QuickTime files may end a list with a lone zero, so stop looking once it is found.
        foreach(Box box in Children(b,parent))if(box.Type==type){found=box;return true;}
        found=new Box();return false;
    }
    // Entries a table claims to have, checked against the room it really has.
    static long Count(Sheet b,Box table,int each){long n=U32(b,(int)table.Body+4);if(table.Body+8+n*each>table.End)throw new Unreadable();return n;}
    // The longest picture or sound track, when the header disagrees with it.
    static double PlayedSeconds(Sheet b,double said){
        double longest=0;Box all=new Box{Body=0,End=b.Length},media,handler,times;
        foreach(Box track in Children(b,all)){
            if(track.Type!="trak"||!Child(b,track,"mdia",out media)||!Child(b,media,"hdlr",out handler)||!Child(b,media,"mdhd",out times))continue;
            string kind=Name(b,handler.Body+8);if(kind=="vide"||kind=="soun")longest=Math.Max(longest,MovieSeconds(b,(int)times.Body));
            if(longest>=said-1)return said;
        }
        // Tracks longer than the film were trimmed without rewriting them; then the header is right.
        return longest>0&&longest<said-1?longest:said;
    }
    static double MovieSeconds(Sheet b,int at){
        bool wide=b[at]==1;double scale=U32(b,at+(wide?20:12));long length=wide?U64(b,at+24):U32(b,at+16);
        if(scale<=0||length<=0||!wide&&length==0xFFFFFFFFL)return 0;
        double seconds=length/scale;return seconds<360000?seconds:0;
    }
    static byte[] Bytes(FileStream s,long at,int size,CancellationToken cancel){
        byte[] data=new byte[size];s.Position=at;int got=0;
        while(got<size){cancel.ThrowIfCancellationRequested();int n=s.Read(data,got,Math.Min(1<<20,size-got));if(n<=0)throw new Unreadable();got+=n;}
        return data;
    }
    static byte[] Slice(Sheet b,Box box){byte[] part=new byte[box.End-box.Body];for(int i=0;i<part.Length;i++)part[i]=b[box.Body+i];return part;}
    static string Name(Sheet b,long at){return new string(new[]{Letter(b[at]),Letter(b[at+1]),Letter(b[at+2]),Letter(b[at+3])});}
    static char Letter(byte value){return value<128?(char)value:'?';}
    static string Hex(byte value){return value.ToString("X2");}
    static int U16(Sheet b,int o){return b[o]<<8|b[o+1];}
    static uint U32(Sheet b,int o){return (uint)b[o]<<24|(uint)b[o+1]<<16|(uint)b[o+2]<<8|b[o+3];}
    static long U64(Sheet b,int o){ulong n=(ulong)U32(b,o)<<32|U32(b,o+4);return n>Int64.MaxValue?Int64.MaxValue:(long)n;}
}
