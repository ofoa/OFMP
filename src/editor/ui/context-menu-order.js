const names = {
  新增节点: "插入节点",
  删除选中节点: "删除节点",
  在选中节点拆线: "拆分线路",
  合并选中节点: "连接路径",
  反转节点顺序: "反转线方向",
  粘贴到当前图层: "粘贴",
  原位粘贴: "粘贴到原位置",
  "转移选中对象到图层…": "移动到图层…",
};
const groups = [
  ["完成绘制", "取消绘制"],
  ["插入节点", "删除节点", "继续绘制", "拆分线路", "连接路径", "断开路径"],
  ["剪切", "复制", "粘贴", "粘贴到原位置", "创建副本"],
  ["自由变换…", "测量对象", "取消测量对象", "反转线方向", "简化节点", "平滑线形"],
  ["面布尔运算", "绘制孔洞/不相连区"],
  [
    "设置桥梁段",
    "设置隧道段",
    "设置地面段",
    "删除桥梁/隧道",
    "尽头样式",
    "生成辅路",
    "设置辅路区段",
    "清除辅路区段",
  ],
  ["移动到图层…", "转换为地名"],
  ["删除区段", "删除对象", "删除图片"],
  ["撤销", "重做", "适合画布", "导入…", "检查地图"],
];
const commands = {
  插入节点: "insertNode",
  继续绘制: "continue",
  拆分线路: "split",
  连接路径: "connect",
  断开路径: "disconnect",
  剪切: "cut",
  复制: "copy",
  粘贴: "paste",
  粘贴到原位置: "pasteInPlace",
  创建副本: "duplicate",
  "自由变换…": "freeTransform",
  反转线方向: "reverse",
  简化节点: "simplify",
  平滑线形: "smooth",
  面布尔运算: "boolean",
  "绘制孔洞/不相连区": "hole",
  撤销: "undo",
  重做: "redo",
  适合画布: "fit",
  "导入…": "import",
  检查地图: "check",
};
export function arrangeContextMenu(items, shortcuts, label) {
  const mapped = items
    .filter((item) => !item.separator)
    .map((item) => ({ ...item, label: names[item.label] || item.label }));
  const out = [],
    used = new Set();
  for (const group of groups) {
    const entries = [];
    for (const title of group)
      for (const item of mapped)
        if (item.label === title && !used.has(item)) {
          const command = commands[title];
          entries.push({
            ...item,
            ...(command ? { shortcut: label(shortcuts[command]) } : {}),
          });
          used.add(item);
        }
    if (entries.length) {
      if (out.length) out.push({ separator: true });
      out.push(...entries);
    }
  }
  const rest = mapped.filter((item) => !used.has(item));
  if (rest.length) {
    if (out.length) out.push({ separator: true });
    out.push(...rest);
  }
  return out;
}
