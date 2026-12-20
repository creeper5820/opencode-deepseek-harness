-- 仅保留与截图失败排查相关的显示器参数（通用化配置）
hl.monitor({
	output = "DP-1",
	mode = "2560x1440@240",
	position = "0x0",
	scale = 1.25,
	transform = 0,
})

for i = 1, 10 do
	hl.workspace_rule({ workspace = tostring(i), monitor = "DP-1" })
end
