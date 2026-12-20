local kMainMod = "SUPER" -- 仅保留与截图相关的快捷键绑定

-- Screenshot
hl.bind(kMainMod .. " + CTRL + R", hl.dsp.exec_cmd("hyprshot --freeze -m region"))
hl.bind(kMainMod .. " + CTRL + W", hl.dsp.exec_cmd("hyprshot --freeze -m window"))
hl.bind(kMainMod .. " + CTRL + O", hl.dsp.exec_cmd("hyprshot --freeze -m output"))
