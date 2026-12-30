Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
repoRoot = fso.GetParentFolderName(fso.GetParentFolderName(scriptDir))
shell.CurrentDirectory = repoRoot
shell.Environment("Process")("FORMPILOT_NO_PAUSE") = "1"
shell.Run "cmd /c """ & repoRoot & "\start-worker.bat""", 0, False
