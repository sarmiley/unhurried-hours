using System;
using System.Runtime.InteropServices;

internal static class NativeFolderPicker {
    [ComImport,Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")] class Dialog {}
    [ComImport,Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IFileDialog {
        [PreserveSig]int Show(IntPtr owner);
        void SetFileTypes(uint count,IntPtr specs);void SetFileTypeIndex(uint value);void GetFileTypeIndex(out uint value);void Advise(IntPtr sink,out uint cookie);void Unadvise(uint cookie);
        void SetOptions(uint value);void GetOptions(out uint value);void SetDefaultFolder(IShellItem item);void SetFolder(IShellItem item);void GetFolder(out IShellItem item);void GetCurrentSelection(out IShellItem item);
        void SetFileName([MarshalAs(UnmanagedType.LPWStr)]string value);void GetFileName(out IntPtr value);void SetTitle([MarshalAs(UnmanagedType.LPWStr)]string value);void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)]string value);void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)]string value);void GetResult(out IShellItem item);
        void AddPlace(IShellItem item,uint location);void SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)]string value);void Close(int code);void SetClientGuid(ref Guid value);void ClearClientData();void SetFilter(IntPtr filter);
    }
    [ComImport,Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IShellItem {
        void BindToHandler(IntPtr context,ref Guid handler,ref Guid iid,out IntPtr value);void GetParent(out IShellItem parent);void GetDisplayName(uint kind,out IntPtr value);void GetAttributes(uint mask,out uint value);void Compare(IShellItem other,uint hint,out int result);
    }
    [DllImport("shell32.dll",CharSet=CharSet.Unicode,PreserveSig=false)]static extern void SHCreateItemFromParsingName(string path,IntPtr context,ref Guid iid,[MarshalAs(UnmanagedType.Interface)]out IShellItem item);
    internal static string Pick(IntPtr owner,string title,string previous){IFileDialog dialog=null;IShellItem item=null;try{dialog=(IFileDialog)new Dialog();uint flags;dialog.GetOptions(out flags);dialog.SetOptions(flags|0x20|0x40|0x800|0x02000000);dialog.SetTitle(title);if(!string.IsNullOrEmpty(previous)&&System.IO.Directory.Exists(previous)){Guid iid=typeof(IShellItem).GUID;SHCreateItemFromParsingName(previous,IntPtr.Zero,ref iid,out item);dialog.SetFolder(item);Marshal.FinalReleaseComObject(item);item=null;}int result=dialog.Show(owner);if(result==unchecked((int)0x800704C7))return null;Marshal.ThrowExceptionForHR(result);dialog.GetResult(out item);IntPtr name;item.GetDisplayName(0x80058000,out name);try{return Marshal.PtrToStringUni(name);}finally{Marshal.FreeCoTaskMem(name);}}finally{if(item!=null)Marshal.FinalReleaseComObject(item);if(dialog!=null)Marshal.FinalReleaseComObject(dialog);}}
}
