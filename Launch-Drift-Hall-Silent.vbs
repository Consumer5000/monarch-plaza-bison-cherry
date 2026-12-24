' Silent desktop launcher for Drift Hall (no lingering console window)
Option Explicit

Dim fso, shell, here
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
here = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = here

If Not fso.FileExists(here & "\node_modules\vite\bin\vite.js") Then
  shell.Run "cmd /c node """ & here & "\scripts\start-local.mjs""", 1, False
Else
  shell.Run "node """ & here & "\scripts\start-local.mjs"" --silent", 0, False
End If
