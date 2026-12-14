' Hidden launcher for the Terrarium frontend (autostart): forwards its arguments to launch-terrarium.ps1 plus -Hidden
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
extra = ""
For Each a In WScript.Arguments
  extra = extra & " " & a
Next
sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & dir & "\launch-terrarium.ps1"" -Hidden" & extra, 0, False
