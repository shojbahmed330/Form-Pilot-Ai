Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
pkg = fso.GetParentFolderName(scriptDir)
nodeExe = ""
nodePathFile = scriptDir & "\node-path.txt"
If fso.FileExists(nodePathFile) Then
  On Error Resume Next
  nodeExe = Trim(fso.OpenTextFile(nodePathFile, 1).ReadAll)
  On Error GoTo 0
End If
If nodeExe = "" Then
  candidate = shell.ExpandEnvironmentStrings("%ProgramFiles%\nodejs\node.exe")
  If fso.FileExists(candidate) Then
    nodeExe = candidate
  Else
    nodeExe = "node"
  End If
End If
shell.CurrentDirectory = pkg
cmd = """" & nodeExe & """ """ & scriptDir & "\start.mjs"" --silent"
shell.Run cmd, 0, False
