using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

internal static class MediaFileActions {
    internal static bool Within(string path,string root) {
        path=Path.GetFullPath(path).TrimEnd(Path.DirectorySeparatorChar);
        root=Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar);
        return path.Equals(root,StringComparison.OrdinalIgnoreCase)||path.StartsWith(root+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase);
    }
    internal static string Resolve(string root,string relative,System.Collections.Concurrent.ConcurrentDictionary<string,bool> verifiedDirs=null) {
        root=Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar);
        string value=(relative??"").Replace('/',Path.DirectorySeparatorChar);
        string name=Path.GetFileName(root);
        if(value.Equals(name,StringComparison.OrdinalIgnoreCase))value="";
        else if(value.StartsWith(name+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))value=value.Substring(name.Length+1);
        if(Path.IsPathRooted(value))throw new IOException("來源必須在目前開啟的書庫內。");
        string result=Path.GetFullPath(Path.Combine(root,value));
        if(!Within(result,root)||result.TrimEnd('\\').Equals(Path.GetPathRoot(result).TrimEnd('\\'),StringComparison.OrdinalIgnoreCase))throw new IOException("無法操作書庫外的路徑或磁碟根目錄。");
        // A junction beneath the selected root must not redirect a mutation elsewhere.
        string leafDir=Path.GetDirectoryName(result);
        if(verifiedDirs!=null&&leafDir!=null&&verifiedDirs.ContainsKey(leafDir)) {
            if((File.GetAttributes(result)&FileAttributes.ReparsePoint)!=0)throw new IOException("此項目經過連結資料夾，請直接開啟原始位置後操作。");
            return result;
        }
        for(string cursor=result;Within(cursor,root)&&!cursor.Equals(root,StringComparison.OrdinalIgnoreCase);cursor=Path.GetDirectoryName(cursor))
            if((File.GetAttributes(cursor)&FileAttributes.ReparsePoint)!=0)throw new IOException("此項目經過連結資料夾，請直接開啟原始位置後操作。");
        if(verifiedDirs!=null&&leafDir!=null&&Within(leafDir,root))verifiedDirs.TryAdd(leafDir,true);
        return result;
    }
    // The archive folder must be a real, writable folder that never swallows a whole library.
    internal static string ValidateArchiveRoot(string path,System.Collections.Generic.IEnumerable<string> libraryRoots) {
        if(String.IsNullOrWhiteSpace(path))throw new IOException("請選擇封存資料夾。");
        string root=Path.IsPathRooted(path)?Path.GetPathRoot(path):"";
        if(!(root.StartsWith(@"\\")||(root.Length==3&&root[1]==':')))throw new IOException("封存資料夾必須是完整路徑。");
        path=Path.GetFullPath(path);
        if(path.TrimEnd('\\').Equals(Path.GetPathRoot(path).TrimEnd('\\'),StringComparison.OrdinalIgnoreCase))throw new IOException("不能直接使用磁碟根目錄，請改選其中的子資料夾。");
        path=path.TrimEnd('\\');
        foreach(string library in libraryRoots)
            if(!String.IsNullOrEmpty(library)&&Within(library,path))throw new IOException("封存資料夾不能是書庫本身或書庫的上層資料夾，請另選位置。");
        Directory.CreateDirectory(path);
        string probe=Path.Combine(path,".slowread-probe-"+Guid.NewGuid().ToString("N"));
        try{using(File.Create(probe)){}File.Delete(probe);}
        catch(Exception error){throw new IOException("封存資料夾無法寫入："+error.Message);}
        return path;
    }
    internal static bool SameVolume(string a,string b){return String.Equals(Path.GetPathRoot(Path.GetFullPath(a)),Path.GetPathRoot(Path.GetFullPath(b)),StringComparison.OrdinalIgnoreCase);}
    internal sealed class ArchiveResult {internal string Destination;internal bool Copied,SourceKept;}
    // Same volume: a rename. Otherwise copy into a private staging folder, verify, rename
    // into place and only then send the original to the Recycle Bin. Never overwrites.
    internal static ArchiveResult MoveToArchive(string source,string destinationRoot,string group,Action<double> progress,CancellationToken cancel,Action<string> recycle,bool forceCopy,bool failAfterCopy) {
        source=Path.GetFullPath(source);destinationRoot=Path.GetFullPath(destinationRoot);
        if(Within(source,destinationRoot)||Within(destinationRoot,source))throw new IOException("不能封存封存區本身，或把資料夾移進自己裡面。");
        string targetRoot=destinationRoot;
        if(!String.IsNullOrWhiteSpace(group)) {
            if(group.IndexOfAny(Path.GetInvalidFileNameChars())>=0||group=="."||group==".."||group.TrimEnd(' ','.')!=group)throw new IOException("作品名稱不是有效的資料夾名稱。");
            targetRoot=Path.Combine(destinationRoot,group);
        }
        bool directory=Directory.Exists(source);
        if(!directory&&!File.Exists(source))throw new FileNotFoundException("原項目已不存在。",source);
        if(!Directory.Exists(Path.GetPathRoot(destinationRoot)))throw new IOException("封存資料夾目前無法使用，請確認磁碟已接上，或更改封存資料夾。");
        Directory.CreateDirectory(targetRoot);
        string name=Path.GetFileName(source.TrimEnd('\\'));
        if(!forceCopy&&SameVolume(source,destinationRoot)) {
            for(int attempt=0;;) {
                string target=FreeName(targetRoot,name,directory);
                if(MoveFileEx(source,target,0))return new ArchiveResult{Destination=target};
                int code=Marshal.GetLastWin32Error();
                if(code==17)break; // A mounted folder can hide a second volume behind one drive letter.
                if(code!=32||++attempt>5)throw new System.ComponentModel.Win32Exception(code);
                Thread.Sleep(200);
            }
        }
        return CopyToArchive(source,targetRoot,name,directory,progress,cancel,recycle,failAfterCopy);
    }
    static string FreeName(string targetRoot,string name,bool directory) {
        string target=Path.Combine(targetRoot,name);
        string stem=directory?name:Path.GetFileNameWithoutExtension(name),extension=directory?"":Path.GetExtension(name);
        for(int n=2;Directory.Exists(target)||File.Exists(target);n++)target=Path.Combine(targetRoot,stem+" ("+n+")"+extension);
        return target;
    }
    static void Collect(string folder,string relative,System.Collections.Generic.List<string> folders,System.Collections.Generic.Dictionary<string,long> files) {
        foreach(var entry in new DirectoryInfo(folder).GetFileSystemInfos()) {
            if((entry.Attributes&FileAttributes.ReparsePoint)!=0)throw new IOException("資料夾內含連結項目，無法安全複製："+entry.Name);
            string child=relative.Length==0?entry.Name:relative+"\\"+entry.Name;
            if((entry.Attributes&FileAttributes.Directory)!=0){folders.Add(child);Collect(entry.FullName,child,folders,files);}
            else files[child]=((FileInfo)entry).Length;
        }
    }
    static ArchiveResult CopyToArchive(string source,string targetRoot,string name,bool directory,Action<double> progress,CancellationToken cancel,Action<string> recycle,bool failAfterCopy) {
        var folders=new System.Collections.Generic.List<string>();
        var files=new System.Collections.Generic.Dictionary<string,long>(StringComparer.OrdinalIgnoreCase);
        if(directory)Collect(source,"",folders,files);else files[""]=new FileInfo(source).Length;
        long total=0;foreach(long size in files.Values)total+=size;
        ulong free,all,totalFree;
        if(GetDiskFreeSpaceEx(targetRoot,out free,out all,out totalFree)&&free<(ulong)total+64UL*1024*1024)
            throw new IOException("封存磁碟空間不足，需要約 "+((total>>20)+64)+" MB，原項目保留。");
        string staging=Path.Combine(targetRoot,".慢讀隨映封存中-"+Guid.NewGuid().ToString("N").Substring(0,12));
        string staged=Path.Combine(staging,name),target=null;
        try {
            Directory.CreateDirectory(staging);
            if(directory){Directory.CreateDirectory(staged);foreach(string folder in folders)Directory.CreateDirectory(Path.Combine(staged,folder));}
            long done=0;
            foreach(var file in files) {
                cancel.ThrowIfCancellationRequested();
                string from=file.Key.Length==0?source:Path.Combine(source,file.Key),to=file.Key.Length==0?staged:Path.Combine(staged,file.Key);
                long before=done;
                CopyProgress report=delegate(long size,long transferred,long a,long b,uint c,uint d,IntPtr e,IntPtr f,IntPtr g){
                    if(progress!=null&&total>0)progress(Math.Min(99,(before+transferred)*100.0/total));
                    return cancel.IsCancellationRequested?1u:0u;
                };
                int stop=0;
                if(!CopyFileEx(from,to,report,IntPtr.Zero,ref stop,1)) {
                    int code=Marshal.GetLastWin32Error();
                    cancel.ThrowIfCancellationRequested();
                    throw new System.ComponentModel.Win32Exception(code);
                }
                GC.KeepAlive(report);
                done+=file.Value;
            }
            // Verify against a fresh listing so a source that changed mid-copy is rejected.
            var after=new System.Collections.Generic.Dictionary<string,long>(StringComparer.OrdinalIgnoreCase);
            var copied=new System.Collections.Generic.Dictionary<string,long>(StringComparer.OrdinalIgnoreCase);
            if(directory){Collect(source,"",new System.Collections.Generic.List<string>(),after);Collect(staged,"",new System.Collections.Generic.List<string>(),copied);}
            else{after[""]=new FileInfo(source).Length;copied[""]=new FileInfo(staged).Length;}
            if(after.Count!=files.Count||copied.Count!=files.Count)throw new IOException("複製後檔案數不一致，原項目保留。");
            foreach(var file in files){long a,b;if(!after.TryGetValue(file.Key,out a)||!copied.TryGetValue(file.Key,out b)||a!=file.Value||b!=file.Value)throw new IOException("複製後檔案大小不一致，原項目保留。");}
            if(failAfterCopy)throw new IOException("測試：複製後中止。");
            cancel.ThrowIfCancellationRequested();
            for(int attempt=0;;attempt++) {
                target=FreeName(targetRoot,name,directory);
                if(MoveFileEx(staged,target,0))break;
                int code=Marshal.GetLastWin32Error();
                if(attempt>5||(code!=183&&code!=80&&code!=32&&code!=5))throw new System.ComponentModel.Win32Exception(code);
                Thread.Sleep(200);
            }
        } finally {RemoveStaging(staging);}
        if(progress!=null)progress(100);
        var result=new ArchiveResult{Destination=target,Copied=true};
        // The archive copy is complete; a declined or failed recycle keeps both.
        try{recycle(source);}catch(Exception){result.SourceKept=true;}
        return result;
    }
    // Only ever removes the staging folder this class created.
    static void RemoveStaging(string staging) {
        try {
            if(!Directory.Exists(staging))return;
            foreach(string entry in Directory.GetFileSystemEntries(staging,"*",SearchOption.AllDirectories))File.SetAttributes(entry,FileAttributes.Normal);
            Directory.Delete(staging,true);
        } catch(IOException){} catch(UnauthorizedAccessException){}
    }
    delegate uint CopyProgress(long totalSize,long transferred,long streamSize,long streamTransferred,uint stream,uint reason,IntPtr sourceFile,IntPtr destinationFile,IntPtr data);
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true,EntryPoint="CopyFileExW")] [return:MarshalAs(UnmanagedType.Bool)] static extern bool CopyFileEx(string source,string target,CopyProgress progress,IntPtr data,ref int cancel,uint flags);
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true,EntryPoint="GetDiskFreeSpaceExW")] [return:MarshalAs(UnmanagedType.Bool)] static extern bool GetDiskFreeSpaceEx(string folder,out ulong free,out ulong total,out ulong totalFree);
    internal static void Recycle(string source,IntPtr owner) {
        object operation=null;IRecycleShellItem item=null;
        try {
            operation=Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("3AD05575-8857-4850-9277-11B85BDB8E09")));
            var action=(IRecycleOperation)operation;
            Check(action.SetOwnerWindow(owner));
            // Recycle, retain undo, and retain Windows' warning if recycling is impossible.
            Check(action.SetOperationFlags(0x00080000|0x20000000|0x0040|0x4000|0x0010|0x0004));
            Guid iid=new Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE");
            Check(SHCreateItemFromParsingName(source,IntPtr.Zero,ref iid,out item));
            Check(action.DeleteItem(item,IntPtr.Zero));Check(action.PerformOperations());
            bool aborted;Check(action.GetAnyOperationsAborted(out aborted));
            if(aborted||File.Exists(source)||Directory.Exists(source))throw new IOException("已取消刪除，原項目仍保留。");
        } finally {if(item!=null)Marshal.FinalReleaseComObject(item);if(operation!=null)Marshal.FinalReleaseComObject(operation);}
    }
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true,EntryPoint="MoveFileExW")] [return:MarshalAs(UnmanagedType.Bool)] static extern bool MoveFileEx(string source,string target,uint flags);
    static void Check(int value){if(value<0)Marshal.ThrowExceptionForHR(value);}
    [DllImport("shell32.dll",CharSet=CharSet.Unicode,PreserveSig=true)] static extern int SHCreateItemFromParsingName(string path,IntPtr context,ref Guid iid,[MarshalAs(UnmanagedType.Interface)]out IRecycleShellItem item);
    [ComImport,Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IRecycleShellItem {
        void BindToHandler(IntPtr context,ref Guid handler,ref Guid iid,out IntPtr value);void GetParent(out IRecycleShellItem parent);
        void GetDisplayName(uint kind,out IntPtr value);void GetAttributes(uint mask,out uint value);void Compare(IRecycleShellItem other,uint hint,out int result);
    }
    [ComImport,Guid("947AAB5F-0A5C-4C13-B4D6-4BF7836FC9F8"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IRecycleOperation {
        [PreserveSig]int Advise(IntPtr sink,out uint cookie);[PreserveSig]int Unadvise(uint cookie);
        [PreserveSig]int SetOperationFlags(uint flags);[PreserveSig]int SetProgressMessage([MarshalAs(UnmanagedType.LPWStr)]string message);
        [PreserveSig]int SetProgressDialog(IntPtr dialog);[PreserveSig]int SetProperties(IntPtr properties);[PreserveSig]int SetOwnerWindow(IntPtr owner);
        [PreserveSig]int ApplyPropertiesToItem(IntPtr item);[PreserveSig]int ApplyPropertiesToItems(IntPtr items);
        [PreserveSig]int RenameItem(IntPtr item,IntPtr name,IntPtr sink);[PreserveSig]int RenameItems(IntPtr items,IntPtr name);
        [PreserveSig]int MoveItem(IntPtr item,IntPtr folder,IntPtr name,IntPtr sink);[PreserveSig]int MoveItems(IntPtr items,IntPtr folder);
        [PreserveSig]int CopyItem(IntPtr item,IntPtr folder,IntPtr name,IntPtr sink);[PreserveSig]int CopyItems(IntPtr items,IntPtr folder);
        [PreserveSig]int DeleteItem([MarshalAs(UnmanagedType.Interface)]IRecycleShellItem item,IntPtr sink);[PreserveSig]int DeleteItems(IntPtr items);
        [PreserveSig]int NewItem(IntPtr folder,uint attributes,IntPtr name,IntPtr template,IntPtr sink);
        [PreserveSig]int PerformOperations();[PreserveSig]int GetAnyOperationsAborted([MarshalAs(UnmanagedType.Bool)]out bool aborted);
    }
}
