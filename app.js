(function () {
  "use strict";

  const STORAGE_KEY = "chuanchuan-board-config-v1";
  const LAYOUT_KEY = "chuanchuan-board-layout-v2";
  const APP_VERSION = 1;
  const ASSET_DB_NAME = "chuanchuan-board-assets";
  const ASSET_DB_VERSION = 1;
  const ASSET_STORE = "assetHandles";

  const FILE_NODE_SIZE = { width: 280, height: 116 };
  const TEXT_NODE_SIZE = { width: 300, height: 156 };
  const DEFAULT_SIDEBAR_WIDTH = 520;
  const DEFAULT_PREVIEW_HEIGHT = 360;

  const sessionAssetCache = new Map();
  const persistedAssetCache = new Map();
  let assetDbPromise = null;
  const electronFilePaths = new Map();

  function isElectron() {
    return typeof window !== 'undefined' && window.electronAPI && typeof window.electronAPI.showItemInFolder === 'function';
  }

  const state = {
    nodes: [],
    edges: [],
    view: { x: 240, y: 160, scale: 1 },
    mode: "edit",
    selectedNodeId: null,
    selectedEdgeId: null,
    previewOpen: true,
    presentationMode: false,
    dragState: null,
    runtimeFiles: new Map(),
    pendingAssetAction: "add",
    pendingRelinkNodeId: null,
    saveTimer: null,
    previewRequestId: 0,
    statusHint: "按 T 创建文本节点",
    inspectorSignature: "",
    sidePanelWidth: DEFAULT_SIDEBAR_WIDTH,
    previewPanelHeight: DEFAULT_PREVIEW_HEIGHT,
    spacePanMode: false,
    selectionBox: null,
    selectedNodeIds: [],
    selectedEdgeIds: [],
    inspectorOpen: false,
  };

  const refs = {};

  window.addEventListener("DOMContentLoaded", init);

  function init() {
    bindRefs();
    bindEvents();
    restoreThemePreference();
    initElectronListeners();
    const restored = loadBoard();
    loadLayoutPreferences();
    applyLayoutPreferences();
    closeInspector();
    if (!state.nodes.length) {
      centerView();
    }
    render(true);
    void restoreCurrentBoardFiles(restored ? "startup" : "fresh");
    if (!restored) {
      setSaveStatus("布局会自动保存到浏览器");
    }
    setHint("拖入任意文件开始搭板");
    refs.workspace.focus({ preventScroll: true });
  }

  function initElectronListeners() {
    if (!isElectron()) {
      return;
    }
    window.electronAPI.onDroppedFilePaths((filePaths) => {
      if (filePaths && filePaths.length > 0) {
        filePaths.forEach((filePath) => {
          const fileName = filePath.split(/[/\\]/).pop();
          electronFilePaths.set(fileName, filePath);
          state.nodes.forEach((node) => {
            if (node.kind === "file" && node.fileRef.name === fileName) {
              node.fileRef.fullPath = filePath;
              if (window.electronAPI.saveFilePath) {
                window.electronAPI.saveFilePath(node.id, filePath);
              }
            }
          });
        });
        render(true);
      }
    });
  }

  function bindRefs() {
    refs.workspace = document.getElementById("workspace");
    refs.mainShell = document.getElementById("mainShell");
    refs.edgeLayer = document.getElementById("edgeLayer");
    refs.nodeLayer = document.getElementById("nodeLayer");
    refs.selectionBox = document.getElementById("selectionBox");
    refs.emptyState = document.getElementById("emptyState");
    refs.dropOverlay = document.getElementById("dropOverlay");
    refs.sidepanel = document.getElementById("sidepanel");
    refs.sidepanelTitle = document.getElementById("sidepanelTitle");
    refs.sidepanelBody = document.getElementById("sidepanelBody");
    refs.selectionStatus = document.getElementById("selectionStatus");
    refs.boardStatus = document.getElementById("boardStatus");
    refs.zoomStatus = document.getElementById("zoomStatus");
    refs.saveStatus = document.getElementById("saveStatus");
    refs.hintStatus = document.getElementById("hintStatus");
    refs.modeIndicator = document.getElementById("modeIndicator");
    refs.missingIndicator = document.getElementById("missingIndicator");
    refs.configInput = document.getElementById("configInput");
    refs.assetInput = document.getElementById("assetInput");
    refs.togglePreviewBtn = document.getElementById("togglePreviewBtn");
    refs.newBoardBtn = document.getElementById("newBoardBtn");
    refs.addFilesBtn = document.getElementById("addFilesBtn");
    refs.addTextBtn = document.getElementById("addTextBtn");
    refs.importBtn = document.getElementById("importBtn");
    refs.exportBtn = document.getElementById("exportBtn");
    refs.toggleInspectorBtn = document.getElementById("toggleInspectorBtn");
    refs.toggleThemeBtn = document.getElementById("toggleThemeBtn");
    refs.editModeBtn = document.getElementById("editModeBtn");
    refs.presentationBtn = document.getElementById("presentationBtn");
    refs.panelResizer = document.getElementById("panelResizer");
    refs.minimap = document.getElementById("minimap");
    refs.minimapContent = document.getElementById("minimapContent");
    refs.minimapViewport = document.getElementById("minimapViewport");
    refs.minimapMeta = document.getElementById("minimapMeta");
    refs.presentationOverlay = document.getElementById("presentationOverlay");
    refs.presentationExitBtn = document.getElementById("presentationExitBtn");
    refs.propertyModal = document.getElementById("propertyModal");
    refs.propertyModalClose = document.getElementById("propertyModalClose");
    refs.propertyModalTitle = document.getElementById("propertyModalTitle");
    refs.propertyModalBody = document.getElementById("propertyModalBody");
  }

  function bindEvents() {
    refs.newBoardBtn.addEventListener("click", handleNewBoard);
    refs.addFilesBtn.addEventListener("click", () => openAssetPicker("add", true));
    refs.addTextBtn.addEventListener("click", () => addTextNodeAtViewportCenter());
    refs.importBtn.addEventListener("click", () => refs.configInput.click());
    refs.exportBtn.addEventListener("click", exportBoard);
    refs.toggleInspectorBtn.addEventListener("click", toggleInspector);
    refs.toggleThemeBtn.addEventListener("click", toggleTheme);
    refs.editModeBtn.addEventListener("click", () => setMode("edit"));
    refs.presentationBtn.addEventListener("click", togglePresentationMode);
    refs.presentationExitBtn.addEventListener("click", exitPresentationMode);
    refs.togglePreviewBtn.addEventListener("click", togglePreview);
    refs.panelResizer.addEventListener("pointerdown", handlePanelResizerPointerDown);

    refs.workspace.addEventListener("wheel", handleWheel, { passive: false });
    refs.workspace.addEventListener("pointerdown", handleWorkspacePointerDown);
    refs.workspace.addEventListener("dragenter", handleDragEnter);
    refs.workspace.addEventListener("dragover", handleDragOver);
    refs.workspace.addEventListener("dragleave", handleDragLeave);
    refs.workspace.addEventListener("drop", handleDrop);
    refs.workspace.addEventListener("keydown", handleKeyDown);
    refs.workspace.addEventListener("keyup", handleKeyUp);
    refs.minimapContent.addEventListener("pointerdown", handleMinimapPointerDown);

    refs.nodeLayer.addEventListener("pointerdown", handleNodePointerDown);
    refs.nodeLayer.addEventListener("click", handleNodeClick);
    refs.edgeLayer.addEventListener("pointerdown", handleEdgePointerDown);
    refs.edgeLayer.addEventListener("click", handleEdgeClick);

    refs.configInput.addEventListener("change", handleConfigImport);
    refs.assetInput.addEventListener("change", handleAssetInput);
    refs.propertyModalClose.addEventListener("click", closePropertyModal);
    refs.propertyModal.querySelector(".property-modal-backdrop").addEventListener("click", closePropertyModal);

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("resize", handleResize);
    window.addEventListener("beforeunload", cleanupObjectUrls);
  }

  function handleNewBoard() {
    const confirmed = window.confirm("新建会清空当前白板布局，但不会删除你电脑上的源文件。继续吗？");
    if (!confirmed) {
      return;
    }
    cleanupObjectUrls();
    state.nodes = [];
    state.edges = [];
    state.runtimeFiles.clear();
    state.selectedNodeId = null;
    state.selectedEdgeId = null;
    centerView();
    persistSoon();
    render(true);
  }

  function resetView() {
    centerView();
    render();
  }

  function centerView() {
    const rect = refs.workspace.getBoundingClientRect();
    state.view.x = Math.max(140, rect.width * 0.32);
    state.view.y = Math.max(120, rect.height * 0.28);
    state.view.scale = 1;
  }

  function togglePresentationMode() {
    state.presentationMode = !state.presentationMode;
    document.body.classList.toggle("is-presentation", state.presentationMode);
    refs.presentationBtn.classList.toggle("is-active", state.presentationMode);
    refs.presentationOverlay.setAttribute("aria-hidden", state.presentationMode ? "false" : "true");
    
    if (state.presentationMode) {
      closeInspector();
      setHint("演示模式已开启，按 Esc 或顶部按钮退出，只能移动画布");
    } else {
      setHint("演示模式已关闭");
    }
    
    render(true);
  }

  function setMode(mode) {
    state.mode = mode;
    refs.workspace.classList.remove("is-connecting");
    refs.workspace.classList.remove("is-linking");
    refs.editModeBtn.classList.toggle("is-active", mode === "edit" || mode === "link");
    refs.modeIndicator.textContent = mode === "link" ? "当前模式：连线" : "当前模式：编辑";
    setHint(mode === "link" ? "拖动节点右下角的连线点到另一个节点" : "拖动节点移动位置，拖动节点上的连线点创建关系");
    render(true);
  }

  function exitPresentationMode() {
    if (state.presentationMode) {
      togglePresentationMode();
    }
  }

  function togglePreview() {
    state.previewOpen = !state.previewOpen;
    refs.togglePreviewBtn.textContent = state.previewOpen ? "预览开" : "预览关";
    render(true);
  }

  function toggleTheme() {
    const isDark = document.body.classList.toggle("is-dark-mode");
    refs.toggleThemeBtn.textContent = isDark ? "浅色" : "深色";
    window.localStorage.setItem("chuanchuan-dark-mode", String(isDark));
    render(true);
  }

  function restoreThemePreference() {
    const saved = window.localStorage.getItem("chuanchuan-dark-mode");
    const isDark = saved === "true";
    if (isDark) {
      document.body.classList.add("is-dark-mode");
      refs.toggleThemeBtn.textContent = "浅色";
    } else {
      refs.toggleThemeBtn.textContent = "深色";
    }
  }

  function handleResize() {
    render();
  }

  function handleDragEnter(event) {
    event.preventDefault();
    refs.dropOverlay.classList.add("is-visible");
  }

  function handleDragOver(event) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    refs.dropOverlay.classList.add("is-visible");
  }

  function handleDragLeave(event) {
    const relatedTarget = event.relatedTarget;
    if (!relatedTarget || !refs.workspace.contains(relatedTarget)) {
      refs.dropOverlay.classList.remove("is-visible");
    }
  }

  async function handleDrop(event) {
    event.preventDefault();
    refs.dropOverlay.classList.remove("is-visible");
    const assets = await extractDroppedAssets(event);
    if (!assets.length) {
      return;
    }
    const worldPoint = clientToWorld(event.clientX, event.clientY);
    await addFilesAsNodes(assets, worldPoint);
  }

  async function openAssetPicker(action, allowMultiple) {
    state.pendingAssetAction = action;
    if (supportsFileHandles() && action !== "match") {
      try {
        const handles = await window.showOpenFilePicker({
          multiple: allowMultiple,
        });
        const assets = await Promise.all(
          handles.map(async (handle) => {
            const file = await handle.getFile();
            let fullPath = "";
            if (isElectron() && handle.getFileHandle) {
              try {
                const result = await window.electronAPI.getFullPathFromHandle(file.name);
                if (result.success) {
                  fullPath = result.path;
                }
              } catch (e) {
                console.error(e);
              }
            }
            return {
              file,
              handle,
              relativePath: "",
              fullPath,
            };
          })
        );
        await processPickedAssets(assets);
        return;
      } catch (error) {
        if (error && error.name === "AbortError") {
          return;
        }
        console.error(error);
      }
    }
    refs.assetInput.value = "";
    refs.assetInput.multiple = allowMultiple;
    if (action === "match") {
      refs.assetInput.setAttribute("webkitdirectory", "");
      refs.assetInput.setAttribute("directory", "");
    } else {
      refs.assetInput.removeAttribute("webkitdirectory");
      refs.assetInput.removeAttribute("directory");
    }
    refs.assetInput.click();
  }

  async function handleAssetInput(event) {
    const files = Array.from(event.target.files || []);
    if (!files.length) {
      return;
    }
    const assets = files.map((file) => ({
      file,
      handle: null,
      relativePath: normalizeRelativePath(file.webkitRelativePath || file.name),
    }));
    await processPickedAssets(assets);
    refs.assetInput.removeAttribute("webkitdirectory");
    refs.assetInput.removeAttribute("directory");
  }

  async function processPickedAssets(assets) {
    if (state.pendingAssetAction === "replace-current" && state.pendingRelinkNodeId) {
      attachFileToNode(state.pendingRelinkNodeId, assets[0]);
      state.pendingRelinkNodeId = null;
      persistSoon();
      render(true);
      return;
    }

    if (state.pendingAssetAction === "match") {
      const count = matchAssetsToMissingNodes(assets);
      setHint(count ? `已自动重绑 ${count} 个文件` : "没有找到可自动匹配的缺失文件");
      persistSoon();
      render(true);
      return;
    }

    await addFilesAsNodes(assets, viewportCenterWorld());
  }

  async function addFilesAsNodes(assets, startPoint) {
    const base = startPoint || viewportCenterWorld();
    assets.forEach((asset, index) => {
      const file = asset.file;
      const offset = getStaggerOffset(index);
      
      let pathHint = asset.relativePath || file.webkitRelativePath || "";
      if (!pathHint && file.name) {
        pathHint = file.name;
      }
      
      const node = createFileNode(asset, {
        x: base.x + offset.x,
        y: base.y + offset.y,
      });
      
      node.fileRef.pathHint = pathHint;
      node.fileRef.relativePath = pathHint;
      if (asset.fullPath) {
        node.fileRef.fullPath = asset.fullPath;
      }
      
      state.nodes.push(node);
      attachFileToNode(node.id, asset, { relativePath: pathHint, fullPath: asset.fullPath || "" });
    });
    state.selectedEdgeId = null;
    state.selectedNodeId = assets.length === 1 ? state.nodes[state.nodes.length - 1].id : null;
    persistSoon();
    render(true);
    setHint(`已加入 ${assets.length} 个文件节点`);
  }

  function getStaggerOffset(index) {
    const column = index % 3;
    const row = Math.floor(index / 3);
    return {
      x: column * 38,
      y: row * 34,
    };
  }

  function createFileNode(asset, position) {
    const file = asset.file;
    const ext = getFileExtension(file.name);
    const previewKind = detectPreviewKind(file, ext);
    const relativePath = normalizeRelativePath(asset.relativePath || "");
    const fullPath = asset.fullPath || "";
    return {
      id: generateId("node"),
      kind: "file",
      x: position.x,
      y: position.y,
      width: FILE_NODE_SIZE.width,
      height: FILE_NODE_SIZE.height,
      note: "",
      fileRef: {
        name: file.name,
        ext,
        mime: file.type || "unknown",
        size: file.size,
        lastModified: file.lastModified || Date.now(),
        previewKind,
        assetId: computeAssetIdFromFile(file),
        relativePath,
        pathHint: relativePath,
        fullPath,
      },
    };
  }

  function createTextNode(position) {
    return {
      id: generateId("node"),
      kind: "text",
      x: position.x,
      y: position.y,
      width: TEXT_NODE_SIZE.width,
      height: TEXT_NODE_SIZE.height,
      title: "新的文本节点",
      content: "在右侧面板输入说明、脚本、演示要点或结论。",
      note: "",
    };
  }

  function addTextNodeAtViewportCenter() {
    const node = createTextNode(viewportCenterWorld());
    state.nodes.push(node);
    state.selectedNodeId = node.id;
    state.selectedEdgeId = null;
    persistSoon();
    render();
    setHint("已创建文本节点");
  }

  function attachFileToNode(nodeId, asset, options = {}) {
    const file = asset.file || asset;
    const handle = asset.handle || options.handle || null;
    const relativePath = normalizeRelativePath(options.relativePath ?? asset.relativePath ?? "");
    const fullPath = options.fullPath ?? asset.fullPath ?? "";
    const previous = state.runtimeFiles.get(nodeId);
    if (previous && previous.objectUrl) {
      URL.revokeObjectURL(previous.objectUrl);
    }
    state.runtimeFiles.set(nodeId, {
      file,
      handle,
      objectUrl: null,
      previewCache: null,
      previewScroll: previous?.previewScroll || { top: 0, left: 0 },
    });

    const node = findNode(nodeId);
    if (!node || node.kind !== "file") {
      return;
    }
    const assetId = options.assetId || node.fileRef?.assetId || computeAssetIdFromFile(file);
    node.fileRef = {
      ...node.fileRef,
      name: file.name,
      ext: getFileExtension(file.name),
      mime: file.type || "unknown",
      size: file.size,
      lastModified: file.lastModified || Date.now(),
      previewKind: detectPreviewKind(file, getFileExtension(file.name)),
      assetId,
      relativePath: relativePath || node.fileRef?.relativePath || "",
      pathHint: relativePath || node.fileRef?.pathHint || node.fileRef?.relativePath || "",
      fullPath: fullPath || node.fileRef?.fullPath || "",
    };
    sessionAssetCache.set(assetId, {
      file,
      handle,
      relativePath: node.fileRef.relativePath || "",
      fullPath: node.fileRef.fullPath || "",
    });
    if (handle) {
      void persistAssetHandle(assetId, handle);
    }
    if (isElectron() && node.fileRef.fullPath) {
      window.electronAPI.saveFilePath(nodeId, node.fileRef.fullPath);
    }
  }

  function matchAssetsToMissingNodes(assets) {
    const candidates = [...assets];
    let matchCount = 0;

    state.nodes.forEach((node) => {
      if (node.kind !== "file" || state.runtimeFiles.has(node.id)) {
        return;
      }
      const matchIndex = candidates.findIndex((asset) => matchFileRef(node.fileRef, asset.file));
      if (matchIndex === -1) {
        return;
      }
      const [match] = candidates.splice(matchIndex, 1);
      attachFileToNode(node.id, match);
      matchCount += 1;
    });

    return matchCount;
  }

  function matchFileRef(fileRef, file) {
    console.log("matchFileRef called, fileRef:", fileRef, "file:", file.name);
    
    // 首先检查路径匹配
    if (fileRef.pathHint) {
      console.log("Checking pathHint:", fileRef.pathHint);
      
      // 检查 webkitRelativePath 匹配
      if (file.webkitRelativePath) {
        const refPath = fileRef.pathHint.toLowerCase();
        const filePath = file.webkitRelativePath.toLowerCase();
        if (refPath.includes(filePath) || filePath.includes(refPath)) {
          console.log("Matched by webkitRelativePath");
          return true;
        }
      }
      
      // 检查路径 hint 包含文件名
      const refPath = fileRef.pathHint.toLowerCase();
      const fileName = file.name.toLowerCase();
      if (refPath.includes(fileName)) {
        console.log("Matched by pathHint contains fileName");
        return true;
      }
    }
    
    // 检查基本信息匹配
    const sameName = (fileRef.name || "").toLowerCase() === file.name.toLowerCase();
    const sameSize = Number(fileRef.size) === Number(file.size);
    const sameModified = Math.abs(Number(fileRef.lastModified) - Number(file.lastModified || 0)) < 2000;
    
    // 更宽松的匹配：只要文件名相同，或者文件名+大小相同都可以
    if (sameName && (sameSize || true)) {
      console.log("Matched by name (with size check)");
      return true;
    }
    
    console.log("No match found");
    return false;
  }

  function handleConfigImport(event) {
    const [file] = Array.from(event.target.files || []);
    if (!file) {
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result || ""));
        await hydrateBoard(parsed, "import");
      } catch (error) {
        console.error(error);
        window.alert("导入失败：这不是一个可识别的配置文件。");
      } finally {
        refs.configInput.value = "";
      }
    };
    reader.readAsText(file, "utf-8");
  }

  async function hydrateBoard(payload, source = "manual") {
    cleanupObjectUrls();
    const liveAssets = new Map();
    state.runtimeFiles.forEach((entry, nodeId) => {
      const node = findNode(nodeId);
      if (!node || node.kind !== "file" || !node.fileRef?.assetId) {
        return;
      }
      liveAssets.set(node.fileRef.assetId, {
        file: entry.file,
        handle: entry.handle || null,
        relativePath: node.fileRef.relativePath || "",
      });
    });
    state.runtimeFiles.clear();
    state.nodes = Array.isArray(payload.nodes) ? payload.nodes.map(normalizeNode) : [];
    state.edges = Array.isArray(payload.edges) ? payload.edges.map(normalizeEdge) : [];
    state.view = normalizeView(payload.view);
    state.selectedNodeId = null;
    state.selectedEdgeId = null;
    persistSoon();
    state.nodes.forEach((node) => {
      if (node.kind !== "file" || !node.fileRef.assetId) {
        return;
      }
      const asset = liveAssets.get(node.fileRef.assetId);
      if (asset) {
        attachFileToNode(node.id, asset, {
          assetId: node.fileRef.assetId,
          relativePath: node.fileRef.relativePath || asset.relativePath || "",
        });
      }
    });
    render(true);
    await restoreCurrentBoardFiles(source);
  }

  function exportBoard() {
    const payload = serializeBoard();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `chuanchuan-board-${formatDateForFilename(new Date())}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    setHint("已导出配置文件，源文件本体不会被打包");
  }

  function serializeBoard() {
    return {
      app: "Chuanchuan Board",
      version: APP_VERSION,
      exportedAt: new Date().toISOString(),
      view: { ...state.view },
      nodes: state.nodes.map((node) => {
        if (node.kind === "text") {
          return {
            id: node.id,
            kind: node.kind,
            x: node.x,
            y: node.y,
            width: node.width,
            height: node.height,
            title: node.title,
            content: node.content,
            note: node.note,
          };
        }
        return {
          id: node.id,
          kind: node.kind,
          x: node.x,
          y: node.y,
          width: node.width,
          height: node.height,
          note: node.note,
          fileRef: { 
            ...node.fileRef,
            pathHint: node.fileRef.pathHint || node.fileRef.relativePath || "",
            fullPath: node.fileRef.fullPath || "",
          },
        };
      }),
      edges: state.edges.map((edge) => ({ ...edge })),
    };
  }

  function loadBoard() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        return false;
      }
      const parsed = JSON.parse(raw);
      state.nodes = Array.isArray(parsed.nodes) ? parsed.nodes.map(normalizeNode) : [];
      state.edges = Array.isArray(parsed.edges) ? parsed.edges.map(normalizeEdge) : [];
      state.view = normalizeView(parsed.view);
      setSaveStatus("已从浏览器恢复布局");
      return true;
    } catch (error) {
      console.error(error);
      setSaveStatus("本地恢复失败");
      return false;
    }
  }

  function normalizeNode(node) {
    if (node.kind === "text") {
      return {
        id: node.id || generateId("node"),
        kind: "text",
        x: Number(node.x) || 0,
        y: Number(node.y) || 0,
        width: Number(node.width) || TEXT_NODE_SIZE.width,
        height: Number(node.height) || TEXT_NODE_SIZE.height,
        title: node.title || "文本节点",
        content: node.content || "",
        note: node.note || "",
      };
    }
    return {
      id: node.id || generateId("node"),
      kind: "file",
      x: Number(node.x) || 0,
      y: Number(node.y) || 0,
      width: Number(node.width) || FILE_NODE_SIZE.width,
      height: Number(node.height) || FILE_NODE_SIZE.height,
      note: node.note || "",
      fileRef: {
        name: node.fileRef?.name || "未命名文件",
        ext: node.fileRef?.ext || getFileExtension(node.fileRef?.name || ""),
        mime: node.fileRef?.mime || "unknown",
        size: Number(node.fileRef?.size) || 0,
        lastModified: Number(node.fileRef?.lastModified) || Date.now(),
        previewKind:
          node.fileRef?.previewKind || detectPreviewKind(node.fileRef || {}, getFileExtension(node.fileRef?.name || "")),
        assetId:
          node.fileRef?.assetId ||
          computeAssetIdFromRef({
            name: node.fileRef?.name,
            size: node.fileRef?.size,
            lastModified: node.fileRef?.lastModified,
          }),
        relativePath: normalizeRelativePath(node.fileRef?.relativePath || ""),
        pathHint: normalizeRelativePath(node.fileRef?.pathHint || node.fileRef?.relativePath || ""),
        fullPath: node.fileRef?.fullPath || "",
      },
    };
  }

  function normalizeEdge(edge) {
    return {
      id: edge.id || generateId("edge"),
      from: edge.from,
      to: edge.to,
      label: edge.label || "",
      color: edge.color || "#54756d",
    };
  }

  function normalizeView(view) {
    return {
      x: Number(view?.x) || 240,
      y: Number(view?.y) || 160,
      scale: clamp(Number(view?.scale) || 1, 0.25, 2.4),
    };
  }

  function persistSoon() {
    window.clearTimeout(state.saveTimer);
    setSaveStatus("保存中...");
    state.saveTimer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(serializeBoard()));
        setSaveStatus("布局已自动保存到浏览器");
      } catch (error) {
        console.error(error);
        setSaveStatus("保存失败");
      }
    }, 240);
  }

  function cleanupObjectUrls() {
    state.runtimeFiles.forEach((entry) => {
      if (entry.objectUrl) {
        URL.revokeObjectURL(entry.objectUrl);
      }
    });
  }

  function handleWorkspacePointerDown(event) {
    if (event.button !== 0 || event.target.closest(".node")) {
      return;
    }
    refs.workspace.focus({ preventScroll: true });

    if (refs.propertyModal.classList.contains("is-open")) {
      closePropertyModal();
    }

    if (state.spacePanMode) {
      state.selectedNodeId = null;
      state.selectedEdgeId = null;
      state.dragState = {
        type: "pan",
        startClientX: event.clientX,
        startClientY: event.clientY,
        originX: state.view.x,
        originY: state.view.y,
      };
      refs.workspace.classList.add("is-panning");
      render(true);
      return;
    }

    state.selectedNodeId = null;
    state.selectedEdgeId = null;
    state.dragState = {
      type: "selection-box",
      startClientX: event.clientX,
      startClientY: event.clientY,
      currentClientX: event.clientX,
      currentClientY: event.clientY,
    };
    state.selectionBox = {
      x: event.clientX,
      y: event.clientY,
      width: 0,
      height: 0,
    };
    closeInspector();
    render(true);
  }

  function handleNodePointerDown(event) {
    if (event.button !== 0) {
      return;
    }
    const anchor = event.target.closest(".node-anchor");
    const nodeElement = event.target.closest(".node");
    if (!nodeElement) {
      return;
    }
    const node = findNode(nodeElement.dataset.nodeId);
    if (!node) {
      return;
    }
    refs.workspace.focus({ preventScroll: true });
    event.stopPropagation();

    if (anchor) {
      state.selectedNodeId = node.id;
      state.selectedEdgeId = null;
      state.dragState = {
        type: "connect-edge",
        fromId: node.id,
        currentClientX: event.clientX,
        currentClientY: event.clientY,
      };
      refs.workspace.classList.add("is-linking");
      return;
    }

    const nodeOrigins = new Map();
    if (state.selectedNodeIds.length > 0 && state.selectedNodeIds.includes(node.id)) {
      state.selectedNodeIds.forEach((id) => {
        const n = findNode(id);
        if (n) {
          nodeOrigins.set(id, { originX: n.x, originY: n.y });
        }
      });
    } else {
      nodeOrigins.set(node.id, { originX: node.x, originY: node.y });
    }

    state.selectedNodeId = node.id;
    state.selectedEdgeId = null;
    
    state.dragState = {
      type: "move-node",
      nodeId: node.id,
      startClientX: event.clientX,
      startClientY: event.clientY,
      originX: node.x,
      originY: node.y,
      nodeOrigins,
    };
  }

  function handleNodeClick(event) {
    const nodeElement = event.target.closest(".node");
    if (!nodeElement) {
      return;
    }
    if (event.target.closest(".node-anchor")) {
      return;
    }
    const nodeId = nodeElement.dataset.nodeId;
    event.stopPropagation();
    refs.workspace.focus({ preventScroll: true });

    if (event.ctrlKey || event.metaKey) {
      if (state.selectedNodeIds.includes(nodeId)) {
        state.selectedNodeIds = state.selectedNodeIds.filter((id) => id !== nodeId);
      } else {
        state.selectedNodeIds.push(nodeId);
      }
      state.selectedNodeId = nodeId;
    } else {
      state.selectedNodeId = nodeId;
      state.selectedNodeIds = [];
      state.selectedEdgeIds = [];
    }
    state.selectedEdgeId = null;

    openPropertyModal();
    render(true);
  }

  function handleEdgePointerDown(event) {
    const hitbox = event.target.closest(".edge-hitbox");
    if (!hitbox) {
      return;
    }
    event.stopPropagation();
    refs.workspace.focus({ preventScroll: true });
  }

  function handleMinimapPointerDown(event) {
    if (!state.nodes.length) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    refs.workspace.focus({ preventScroll: true });
    state.dragState = {
      type: "minimap-navigate",
    };
    navigateFromMinimap(event);
  }

  function handleEdgeClick(event) {
    const hitbox = event.target.closest(".edge-hitbox");
    if (!hitbox) {
      return;
    }
    const edgeId = hitbox.dataset.edgeId;
    if (event.ctrlKey || event.metaKey) {
      if (state.selectedEdgeIds.includes(edgeId)) {
        state.selectedEdgeIds = state.selectedEdgeIds.filter((id) => id !== edgeId);
      } else {
        state.selectedEdgeIds.push(edgeId);
      }
    } else {
      state.selectedEdgeId = edgeId;
      state.selectedNodeId = null;
      state.selectedEdgeIds = [];
    }
    openPropertyModal();
    render(true);
  }

  function handlePointerMove(event) {
    if (!state.dragState) {
      return;
    }
    if (state.dragState.type === "minimap-navigate") {
      navigateFromMinimap(event);
      return;
    }
    if (state.dragState.type === "resize-sidebar") {
      const delta = state.dragState.startClientX - event.clientX;
      state.sidePanelWidth = clamp(state.dragState.startWidth + delta, 360, 760);
      applyLayoutPreferences();
      render();
      return;
    }
    if (state.dragState.type === "resize-preview") {
      const delta = event.clientY - state.dragState.startClientY;
      state.previewPanelHeight = clamp(state.dragState.startHeight + delta, 220, 720);
      applyLayoutPreferences();
      render();
      return;
    }
    if (state.dragState.type === "connect-edge") {
      state.dragState.currentClientX = event.clientX;
      state.dragState.currentClientY = event.clientY;
      refs.workspace.classList.add("is-linking");
      render();
      return;
    }
    if (state.dragState.type === "pan") {
      state.view.x = state.dragState.originX + (event.clientX - state.dragState.startClientX);
      state.view.y = state.dragState.originY + (event.clientY - state.dragState.startClientY);
      render();
      return;
    }

    if (state.dragState.type === "selection-box") {
      state.dragState.currentClientX = event.clientX;
      state.dragState.currentClientY = event.clientY;
      const minX = Math.min(state.dragState.startClientX, event.clientX);
      const minY = Math.min(state.dragState.startClientY, event.clientY);
      const maxX = Math.max(state.dragState.startClientX, event.clientX);
      const maxY = Math.max(state.dragState.startClientY, event.clientY);
      state.selectionBox = {
        x: minX,
        y: minY,
        width: maxX - minX,
        height: maxY - minY,
      };
      updateSelectionFromBox();
      render();
      return;
    }

    if (state.dragState.type === "move-node") {
      const deltaX = (event.clientX - state.dragState.startClientX) / state.view.scale;
      const deltaY = (event.clientY - state.dragState.startClientY) / state.view.scale;

      if (state.selectedNodeIds.length > 1) {
        state.selectedNodeIds.forEach((nodeId) => {
          const node = findNode(nodeId);
          if (node && state.dragState.nodeOrigins.has(nodeId)) {
            const origin = state.dragState.nodeOrigins.get(nodeId);
            node.x = snap(node, origin.originX + deltaX);
            node.y = snap(node, origin.originY + deltaY);
          }
        });
      } else {
        const node = findNode(state.dragState.nodeId);
        if (node) {
          node.x = snap(node, state.dragState.originX + deltaX);
          node.y = snap(node, state.dragState.originY + deltaY);
        }
      }
      render();
    }
  }

  function handlePointerUp() {
    if (!state.dragState) {
      return;
    }
    if (state.dragState.type === "connect-edge") {
      const targetElement = document.elementFromPoint(
        state.dragState.currentClientX,
        state.dragState.currentClientY
      );
      const targetNode = targetElement ? targetElement.closest(".node") : null;
      if (targetNode && targetNode.dataset.nodeId !== state.dragState.fromId) {
        createEdge(state.dragState.fromId, targetNode.dataset.nodeId);
        state.selectedNodeId = targetNode.dataset.nodeId;
        persistSoon();
        setHint("连线已创建");
      }
    }
    if (state.dragState.type === "move-node") {
      persistSoon();
    }
    if (state.dragState.type === "resize-sidebar" || state.dragState.type === "resize-preview") {
      persistLayoutPreferences();
    }
    if (state.dragState.type === "selection-box") {
      state.selectionBox = null;
    }
    refs.workspace.classList.remove("is-panning");
    refs.workspace.classList.remove("is-linking");
    refs.panelResizer.classList.remove("is-active");
    document.querySelector(".preview-resizer")?.classList.remove("is-active");
    state.dragState = null;
    render();
  }

  function handleWheel(event) {
    event.preventDefault();
    const rect = refs.workspace.getBoundingClientRect();
    const cursorX = event.clientX - rect.left;
    const cursorY = event.clientY - rect.top;
    const worldBeforeZoom = screenToWorld(cursorX, cursorY);
    const zoomFactor = Math.exp(-event.deltaY * 0.001);
    const nextScale = clamp(state.view.scale * zoomFactor, 0.25, 2.4);

    state.view.scale = nextScale;
    state.view.x = cursorX - worldBeforeZoom.x * nextScale;
    state.view.y = cursorY - worldBeforeZoom.y * nextScale;
    render();
  }

  function handleKeyDown(event) {
    const target = event.target;
    const isTypingTarget =
      target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target.isContentEditable;

    if (event.key === " " && !isTypingTarget) {
      event.preventDefault();
      state.spacePanMode = true;
      refs.workspace.classList.add("is-space-pan");
      return;
    }

    if (event.key.toLowerCase() === "l" && !isTypingTarget) {
      event.preventDefault();
      setMode("link");
      return;
    }

    if (event.key.toLowerCase() === "t" && !isTypingTarget) {
      event.preventDefault();
      addTextNodeAtViewportCenter();
      return;
    }

    if (event.key.toLowerCase() === "v" && !isTypingTarget) {
      event.preventDefault();
      setMode("edit");
      return;
    }

    if ((event.key === "Delete" || event.key === "Backspace") && !isTypingTarget) {
      if (state.selectedEdgeIds.length > 0) {
        event.preventDefault();
        deleteSelectedEdges();
      } else if (state.selectedNodeIds.length > 0) {
        event.preventDefault();
        deleteSelectedNodes();
      } else if (state.selectedEdgeId) {
        event.preventDefault();
        deleteSelectedEdge();
      } else if (state.selectedNodeId) {
        event.preventDefault();
        deleteSelectedNode();
      }
      return;
    }

    if (event.key === "Escape") {
      if (state.presentationMode) {
        exitPresentationMode();
        return;
      }
      state.selectedNodeId = null;
      state.selectedEdgeId = null;
      state.selectedNodeIds = [];
      state.selectedEdgeIds = [];
      refs.workspace.classList.remove("is-linking");
      state.dragState = null;
      closeInspector();
      render(true);
    }
  }

  function handleKeyUp(event) {
    if (event.key === " ") {
      state.spacePanMode = false;
      refs.workspace.classList.remove("is-space-pan");
    }
  }

  function deleteSelectedNode() {
    const nodeId = state.selectedNodeId;
    if (!nodeId) {
      return;
    }
    const runtime = state.runtimeFiles.get(nodeId);
    if (runtime && runtime.objectUrl) {
      URL.revokeObjectURL(runtime.objectUrl);
    }
    state.runtimeFiles.delete(nodeId);
    state.nodes = state.nodes.filter((node) => node.id !== nodeId);
    state.edges = state.edges.filter((edge) => edge.from !== nodeId && edge.to !== nodeId);
    state.selectedNodeId = null;
    persistSoon();
    render();
  }

  function deleteSelectedEdge() {
    const edgeId = state.selectedEdgeId;
    if (!edgeId) {
      return;
    }
    state.edges = state.edges.filter((edge) => edge.id !== edgeId);
    state.selectedEdgeId = null;
    persistSoon();
    render();
  }

  function deleteSelectedEdges() {
    if (state.selectedEdgeIds.length === 0) {
      return;
    }
    const idsToDelete = new Set(state.selectedEdgeIds);
    state.edges = state.edges.filter((edge) => !idsToDelete.has(edge.id));
    state.selectedEdgeIds = [];
    persistSoon();
    render();
  }

  function deleteSelectedNodes() {
    if (state.selectedNodeIds.length === 0) {
      return;
    }
    const idsToDelete = new Set(state.selectedNodeIds);
    state.selectedNodeIds.forEach((nodeId) => {
      const runtime = state.runtimeFiles.get(nodeId);
      if (runtime && runtime.objectUrl) {
        URL.revokeObjectURL(runtime.objectUrl);
      }
      state.runtimeFiles.delete(nodeId);
    });
    state.nodes = state.nodes.filter((node) => !idsToDelete.has(node.id));
    state.edges = state.edges.filter((edge) => !idsToDelete.has(edge.from) && !idsToDelete.has(edge.to));
    state.selectedNodeIds = [];
    persistSoon();
    render();
  }

  function createEdge(fromId, toId) {
    const exists = state.edges.some(
      (edge) => (edge.from === fromId && edge.to === toId) || (edge.from === toId && edge.to === fromId)
    );
    if (exists) {
      setHint("这两个节点之间已经有连线了");
      return;
    }
    state.edges.push({
      id: generateId("edge"),
      from: fromId,
      to: toId,
      label: "",
      color: "#54756d",
    });
  }

  function updateSelectionFromBox() {
    if (!state.selectionBox) {
      return;
    }
    const box = state.selectionBox;
    const rect = refs.workspace.getBoundingClientRect();

    const selectedNodes = [];
    const selectedEdges = [];

    state.nodes.forEach((node) => {
      const screenPoint = worldToScreen(node.x, node.y);
      const nodeRect = {
        left: rect.left + screenPoint.x,
        top: rect.top + screenPoint.y,
        right: rect.left + screenPoint.x + node.width * state.view.scale,
        bottom: rect.top + screenPoint.y + node.height * state.view.scale,
      };

      if (
        nodeRect.left < box.x + box.width &&
        nodeRect.right > box.x &&
        nodeRect.top < box.y + box.height &&
        nodeRect.bottom > box.y
      ) {
        selectedNodes.push(node.id);
      }
    });

    state.edges.forEach((edge) => {
      const fromNode = findNode(edge.from);
      const toNode = findNode(edge.to);
      if (!fromNode || !toNode) {
        return;
      }
      const fromScreen = worldToScreen(fromNode.x + fromNode.width / 2, fromNode.y + fromNode.height / 2);
      const toScreen = worldToScreen(toNode.x + toNode.width / 2, toNode.y + toNode.height / 2);
      const edgePoint = {
        x: rect.left + (fromScreen.x + toScreen.x) / 2,
        y: rect.top + (fromScreen.y + toScreen.y) / 2,
      };

      if (
        edgePoint.x > box.x &&
        edgePoint.x < box.x + box.width &&
        edgePoint.y > box.y &&
        edgePoint.y < box.y + box.height
      ) {
        selectedEdges.push(edge.id);
      }
    });

    state.selectedNodeIds = selectedNodes;
    state.selectedEdgeIds = selectedEdges;
  }

  function closeInspector() {
    state.inspectorOpen = false;
    refs.sidepanel.classList.remove("is-open");
    refs.toggleInspectorBtn.classList.remove("is-active");
    refs.mainShell?.classList.remove("has-sidepanel");
  }

  function openInspector() {
    state.inspectorOpen = true;
    refs.sidepanel.classList.add("is-open");
    refs.toggleInspectorBtn.classList.add("is-active");
    refs.mainShell?.classList.add("has-sidepanel");
  }

  function toggleInspector() {
    if (state.selectedNodeId || state.selectedEdgeId) {
      openPropertyModal();
    } else {
      setHint("请先选择一个节点或连线");
    }
  }

  function openPropertyModal() {
    const selectedNode = findNode(state.selectedNodeId);
    const selectedEdge = findEdge(state.selectedEdgeId);

    if (selectedNode) {
      if (selectedNode.kind === "file") {
        renderFilePropertyModal(selectedNode);
      } else {
        renderTextPropertyModal(selectedNode);
      }
    } else if (selectedEdge) {
      renderEdgePropertyModal(selectedEdge);
    } else {
      renderBoardPropertyModal();
    }

    refs.propertyModal.classList.add("is-open");
    refs.propertyModal.setAttribute("aria-hidden", "false");
  }

  function closePropertyModal() {
    refs.propertyModal.classList.remove("is-open");
    refs.propertyModal.setAttribute("aria-hidden", "true");
    state.selectedNodeId = null;
    state.selectedEdgeId = null;
    render(true);
  }

  function renderFilePropertyModal(node) {
    const attached = state.runtimeFiles.has(node.id);
    const fileMeta = node.fileRef;
    refs.propertyModalTitle.textContent = fileMeta.name || "文件属性";

    refs.propertyModalBody.innerHTML = `
      <section class="panel-section">
        <h3 class="panel-title">文件预览</h3>
        <div class="panel-card">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
            <span style="font-size: 13px; color: #666;">点击下方全屏按钮放大查看</span>
            <button id="fullscreenPreviewBtn" style="padding: 6px 12px; background: #54756d; color: white; border: none; border-radius: 4px; cursor: pointer; font-size: 13px;">↗ 全屏预览</button>
          </div>
          <div class="preview-slot" id="modalPreviewSlot">
            <p class="preview-empty-copy">正在加载预览...</p>
          </div>
        </div>
      </section>

      <section class="panel-section">
        <h3 class="panel-title">文件信息</h3>
        <div class="panel-card">
          <ul class="meta-list">
            <li><strong>文件名</strong>：${escapeHtml(fileMeta.name)}</li>
            <li><strong>格式</strong>：${escapeHtml((fileMeta.ext || "file").toUpperCase())}</li>
            <li><strong>大小</strong>：${formatBytes(fileMeta.size)}</li>
            <li><strong>修改时间</strong>：${formatTime(fileMeta.lastModified)}</li>
            <li><strong>预览能力</strong>：${escapeHtml(getPreviewBadge(fileMeta.previewKind))}</li>
          </ul>
        </div>
      </section>

      <section class="panel-section">
        <h3 class="panel-title">本地路径</h3>
        <div class="panel-card">
          <div class="path-display" style="word-break: break-all;">${escapeHtml(fileMeta.fullPath || fileMeta.pathHint || "浏览器无法获取本地路径")}</div>
          <p class="path-note">${fileMeta.fullPath ? "完整的本地文件路径" : fileMeta.pathHint ? "以上为拖入文件时的路径提示，可能不完整" : "由于浏览器安全限制，无法获取完整的本地文件路径"}</p>
          ${isElectron() && fileMeta.fullPath ? `<button id="showInFolderBtn" style="margin-top: 10px; padding: 8px 16px; background: #54756d; color: white; border: none; border-radius: 4px; cursor: pointer; width: 100%; font-size: 14px;">📂 在文件夹中显示</button>` : ""}
        </div>
      </section>

      <section class="panel-section">
        <h3 class="panel-title">备注</h3>
        <div class="panel-card">
          <label>
            <span class="field-label">文件备注</span>
            <textarea class="field-textarea" id="fileNoteInput">${escapeHtml(node.note || "")}</textarea>
          </label>
        </div>
      </section>
    `;

    const noteInput = document.getElementById("fileNoteInput");
    noteInput.addEventListener("input", () => {
      node.note = noteInput.value;
      persistSoon();
    });

    const fullscreenBtn = document.getElementById("fullscreenPreviewBtn");
    if (fullscreenBtn) {
      fullscreenBtn.addEventListener("click", openFullscreenPreview);
    }

    const showInFolderBtn = document.getElementById("showInFolderBtn");
    if (showInFolderBtn && node.fileRef.fullPath) {
      showInFolderBtn.addEventListener("click", async () => {
        if (isElectron()) {
          try {
            await window.electronAPI.showItemInFolder(node.fileRef.fullPath);
          } catch (error) {
            console.error("Error showing in folder:", error);
            setHint("无法打开文件夹");
          }
        }
      });
    }

    loadModalPreview(node);
  }

  let currentFullscreenPreview = null;

  async function loadModalPreview(node) {
    const previewSlot = document.getElementById("modalPreviewSlot");
    if (!previewSlot) return;

    const file = resolveRuntimeFile(node.id);
    if (!file) {
      previewSlot.innerHTML = `
        <div>
          <p class="preview-empty-copy">文件未绑定到当前浏览器会话</p>
          <p class="preview-empty-copy">点击"绑定文件"重新选择本地文件</p>
        </div>
      `;
      return;
    }

    try {
      const preview = await buildPreview(node.id, file, node.fileRef.previewKind);
      currentFullscreenPreview = preview;
      renderModalPreviewContent(previewSlot, preview);
    } catch (error) {
      console.error(error);
      previewSlot.innerHTML = `<p class="preview-empty-copy">无法预览此文件格式</p>`;
    }
  }

  function openFullscreenPreview() {
    if (!currentFullscreenPreview) return;
    
    const overlay = document.createElement("div");
    overlay.id = "fullscreenPreviewOverlay";
    overlay.style.cssText = `
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      background: rgba(0, 0, 0, 0.95);
      z-index: 10000;
      display: flex;
      align-items: center;
      justify-content: center;
    `;
    
    const closeBtn = document.createElement("button");
    closeBtn.textContent = "✕ 关闭";
    closeBtn.style.cssText = `
      position: absolute;
      top: 20px;
      right: 20px;
      background: #333;
      color: white;
      border: none;
      padding: 10px 20px;
      border-radius: 6px;
      cursor: pointer;
      font-size: 16px;
      z-index: 10001;
    `;
    closeBtn.onclick = () => document.body.removeChild(overlay);
    overlay.onclick = (e) => {
      if (e.target === overlay) document.body.removeChild(overlay);
    };
    overlay.appendChild(closeBtn);
    
    const container = document.createElement("div");
    container.style.cssText = `
      max-width: 90vw;
      max-height: 90vh;
      overflow: auto;
      background: white;
      border-radius: 8px;
    `;
    
    if (currentFullscreenPreview.type === "image") {
      const img = document.createElement("img");
      img.src = currentFullscreenPreview.url;
      img.style.cssText = "max-width: 100%; max-height: 85vh; display: block;";
      container.appendChild(img);
    } else if (currentFullscreenPreview.type === "pdf") {
      container.innerHTML = `<iframe title="PDF 预览" src="${currentFullscreenPreview.url}" style="width: 90vw; height: 85vh; border: none;"></iframe>`;
    } else if (currentFullscreenPreview.type === "video") {
      container.innerHTML = `<video controls src="${currentFullscreenPreview.url}" style="max-width: 90vw; max-height: 85vh;"></video>`;
    } else if (currentFullscreenPreview.type === "audio") {
      container.innerHTML = `<audio controls src="${currentFullscreenPreview.url}" style="width: 500px;"></audio>`;
    } else if (currentFullscreenPreview.type === "text") {
      container.innerHTML = `<pre style="padding: 20px; max-width: 90vw; max-height: 85vh; overflow: auto; white-space: pre-wrap;">${escapeHtml(currentFullscreenPreview.content)}</pre>`;
    } else if (currentFullscreenPreview.type === "html") {
      container.innerHTML = `<div style="padding: 20px; max-width: 90vw; max-height: 85vh; overflow: auto;">${currentFullscreenPreview.content}</div>`;
    } else if (currentFullscreenPreview.type === "sheet") {
      container.innerHTML = `<div style="padding: 20px; max-width: 90vw; max-height: 85vh; overflow: auto;">${currentFullscreenPreview.content}</div>`;
    }
    
    overlay.appendChild(container);
    document.body.appendChild(overlay);
  }

  function renderModalPreviewContent(slot, preview) {
    if (preview.type === "image") {
      slot.innerHTML = "";
      const image = document.createElement("img");
      image.alt = "文件预览";
      image.src = preview.url;
      slot.appendChild(image);
      return;
    }

    if (preview.type === "pdf") {
      slot.innerHTML = `<iframe title="PDF 预览" src="${escapeAttribute(preview.url)}"></iframe>`;
      return;
    }

    if (preview.type === "video") {
      slot.innerHTML = `<video controls src="${escapeAttribute(preview.url)}"></video>`;
      return;
    }

    if (preview.type === "audio") {
      slot.innerHTML = `<audio controls src="${escapeAttribute(preview.url)}"></audio>`;
      return;
    }

    if (preview.type === "text") {
      slot.innerHTML = `<div class="preview-scroll-host"><pre>${escapeHtml(preview.content)}</pre></div>`;
      return;
    }

    if (preview.type === "html") {
      slot.innerHTML = `<div class="preview-scroll-host"><div class="doc-preview">${preview.content}</div></div>`;
      return;
    }

    if (preview.type === "sheet") {
      slot.innerHTML = `<div class="preview-scroll-host"><div class="sheet-preview">${preview.content}</div></div>`;
      return;
    }

    slot.innerHTML = `<p class="preview-empty-copy">${escapeHtml(preview.content || "暂不支持浏览器预览")}</p>`;
  }

  function renderTextPropertyModal(node) {
    refs.propertyModalTitle.textContent = node.title || "文本属性";

    refs.propertyModalBody.innerHTML = `
      <section class="panel-section">
        <h3 class="panel-title">文本内容</h3>
        <div class="panel-card">
          <label>
            <span class="field-label">标题</span>
            <input class="field-input" id="textTitleInput" value="${escapeAttribute(node.title || "")}" />
          </label>
          <label>
            <span class="field-label">正文</span>
            <textarea class="field-textarea" id="textContentInput">${escapeHtml(node.content || "")}</textarea>
          </label>
          <label>
            <span class="field-label">备注</span>
            <textarea class="field-textarea" id="textNoteInput">${escapeHtml(node.note || "")}</textarea>
          </label>
        </div>
      </section>

      <section class="panel-section">
        <h3 class="panel-title">节点信息</h3>
        <div class="panel-card">
          <ul class="meta-list">
            <li><strong>ID</strong>：${escapeHtml(node.id)}</li>
            <li><strong>坐标</strong>：${Math.round(node.x)}, ${Math.round(node.y)}</li>
            <li><strong>尺寸</strong>：${Math.round(node.width)} × ${Math.round(node.height)}</li>
          </ul>
        </div>
      </section>
    `;

    const titleInput = document.getElementById("textTitleInput");
    const contentInput = document.getElementById("textContentInput");
    const noteInput = document.getElementById("textNoteInput");

    if (!titleInput || !contentInput) {
      return;
    }

    titleInput.addEventListener("input", () => {
      const targetNode = findNode(node.id);
      if (targetNode) {
        targetNode.title = titleInput.value;
        persistSoon();
        refs.propertyModalTitle.textContent = targetNode.title || "文本属性";
        renderNodes();
      }
    });
    contentInput.addEventListener("input", () => {
      const targetNode = findNode(node.id);
      if (targetNode) {
        targetNode.content = contentInput.value;
        persistSoon();
        renderNodes();
      }
    });
    noteInput.addEventListener("input", () => {
      const targetNode = findNode(node.id);
      if (targetNode) {
        targetNode.note = noteInput.value;
        persistSoon();
      }
    });
  }

  function renderEdgePropertyModal(edge) {
    refs.propertyModalTitle.textContent = "连线设置";

    refs.propertyModalBody.innerHTML = `
      <section class="panel-section">
        <h3 class="panel-title">连线属性</h3>
        <div class="panel-card">
          <label>
            <span class="field-label">标签</span>
            <input class="field-input" id="edgeLabelInput" value="${escapeAttribute(edge.label || "")}" />
          </label>
          <label>
            <span class="field-label">颜色</span>
            <input class="field-input" id="edgeColorInput" type="color" value="${escapeAttribute(edge.color || "#54756d")}" />
          </label>
        </div>
      </section>

      <section class="panel-section">
        <h3 class="panel-title">连线信息</h3>
        <div class="panel-card">
          <ul class="meta-list">
            <li><strong>起点</strong>：${escapeHtml(edge.from)}</li>
            <li><strong>终点</strong>：${escapeHtml(edge.to)}</li>
          </ul>
        </div>
      </section>
    `;

    const labelInput = document.getElementById("edgeLabelInput");
    const colorInput = document.getElementById("edgeColorInput");

    labelInput.addEventListener("input", () => {
      edge.label = labelInput.value;
      persistSoon();
      renderEdges();
    });
    colorInput.addEventListener("input", () => {
      edge.color = colorInput.value;
      persistSoon();
      renderEdges();
    });
  }

  function renderBoardPropertyModal() {
    const missingNodes = getMissingFileNodes();
    refs.propertyModalTitle.textContent = "白板总览";

    refs.propertyModalBody.innerHTML = `
      <section class="panel-section">
        <h3 class="panel-title">白板统计</h3>
        <div class="panel-card">
          <ul class="meta-list">
            <li><strong>节点总数</strong>：${state.nodes.length}</li>
            <li><strong>连线总数</strong>：${state.edges.length}</li>
            <li><strong>文件节点</strong>：${state.nodes.filter((node) => node.kind === "file").length}</li>
            <li><strong>文本节点</strong>：${state.nodes.filter((node) => node.kind === "text").length}</li>
            <li><strong>缺失文件</strong>：${missingNodes.length}</li>
          </ul>
        </div>
      </section>

      <section class="panel-section">
        <h3 class="panel-title">使用提示</h3>
        <div class="panel-card">
          <ul class="meta-list">
            <li><strong>拖拽</strong>：支持任何格式进入白板作为节点</li>
            <li><strong>预览</strong>：选中文件后点击属性查看预览</li>
            <li><strong>连线</strong>：拖动节点右下角的连线点到另一个节点</li>
            <li><strong>导出</strong>：仅导出布局和文件引用信息</li>
          </ul>
        </div>
      </section>
    `;
  }

  function render(forceInspector = false) {
    renderGrid();
    renderNodes();
    renderEdges();
    renderMinimap();
    renderSelectionBox();
    const signature = getInspectorSignature();
    if (forceInspector || signature !== state.inspectorSignature) {
      state.inspectorSignature = signature;
      renderSidepanel();
    }
    renderStatus();
  }

  function renderSelectionBox() {
    if (!state.selectionBox || state.selectionBox.width === 0 || state.selectionBox.height === 0) {
      refs.selectionBox.style.display = "none";
      return;
    }
    refs.selectionBox.style.display = "block";
    refs.selectionBox.style.left = `${state.selectionBox.x}px`;
    refs.selectionBox.style.top = `${state.selectionBox.y}px`;
    refs.selectionBox.style.width = `${state.selectionBox.width}px`;
    refs.selectionBox.style.height = `${state.selectionBox.height}px`;
  }

  function renderGrid() {
    const minor = clamp(48 * state.view.scale, 24, 120);
    const major = minor * 5;
    refs.workspace.style.setProperty("--grid-size", `${minor}px`);
    refs.workspace.style.setProperty("--grid-major-size", `${major}px`);
    refs.workspace.style.setProperty("--grid-offset-x", `${mod(state.view.x, major)}px`);
    refs.workspace.style.setProperty("--grid-offset-y", `${mod(state.view.y, major)}px`);
  }

  function renderNodes() {
    refs.nodeLayer.innerHTML = "";
    const scale = state.view.scale;

    state.nodes
      .slice()
      .sort((a, b) => {
        if (a.id === state.selectedNodeId) {
          return 1;
        }
        if (b.id === state.selectedNodeId) {
          return -1;
        }
        return 0;
      })
      .forEach((node) => {
        const screenPoint = worldToScreen(node.x, node.y);
        const nodeElement = document.createElement("article");
        const visual = node.kind === "file" ? getFileVisual(node.fileRef) : null;
        const isSelected = node.id === state.selectedNodeId;
        const isMultiSelected = state.selectedNodeIds.includes(node.id);
        nodeElement.className = [
          "node",
          `type-${node.kind}`,
          isSelected ? "is-selected" : "",
          isMultiSelected ? "is-multi-selected" : "",
          visual ? `theme-${visual.theme}` : "",
        ]
          .filter(Boolean)
          .join(" ");
        nodeElement.dataset.nodeId = node.id;
        nodeElement.style.width = `${node.width}px`;
        nodeElement.style.minHeight = `${node.height}px`;
        nodeElement.style.transform = `translate(${screenPoint.x}px, ${screenPoint.y}px) scale(${scale})`;
        nodeElement.style.zIndex = isSelected ? "4" : isMultiSelected ? "3" : "2";

        if (node.kind === "text") {
          nodeElement.innerHTML = renderTextNodeMarkup(node);
        } else {
          nodeElement.innerHTML = renderFileNodeMarkup(node);
        }

        refs.nodeLayer.appendChild(nodeElement);
      });
  }

  function updateTextNodeInDOM(node) {
    const nodeElement = document.querySelector(`[data-node-id="${node.id}"]`);
    if (!nodeElement) {
      return;
    }
    const titleEl = nodeElement.querySelector(".node-title");
    const snippetEl = nodeElement.querySelector(".node-snippet");
    if (titleEl) {
      titleEl.textContent = node.title || "文本节点";
    }
    if (snippetEl) {
      snippetEl.textContent = node.content || "";
    }
  }

  function renderTextNodeMarkup(node) {
    return `
      <div class="node-accent"></div>
      <div class="node-header">
        <div class="node-glyph">TEXT</div>
        <div class="node-title-block">
          <h3 class="node-title">${escapeHtml(node.title || "文本节点")}</h3>
          <p class="node-subtitle">可编辑讲解节点</p>
        </div>
        <span class="meta-chip node-status">文本</span>
      </div>
      <div class="node-body">
        <p class="node-snippet">${escapeHtml(node.content || "")}</p>
        <p class="node-handle-tip">拖右下角连线点建立关系</p>
      </div>
      <button class="node-anchor" type="button" title="从这个节点开始连线">+</button>
    `;
  }

  function renderFileNodeMarkup(node) {
    const missing = !state.runtimeFiles.has(node.id);
    const visual = getFileVisual(node.fileRef);
    const previewBadge = getPreviewBadge(node.fileRef.previewKind);
    const isImage = node.fileRef.previewKind === "image";
    let imagePreview = "";

    if (isImage && !missing) {
      const file = resolveRuntimeFile(node.id);
      if (file) {
        const objectUrl = ensureObjectUrl(node.id, file);
        imagePreview = `<div class="node-image-preview"><img src="${escapeAttribute(objectUrl)}" alt="${escapeHtml(node.fileRef.name)}" /></div>`;
      }
    }

    return `
      <div class="node-accent"></div>
      <div class="node-header">
        <div class="node-glyph">${escapeHtml(visual.glyph)}</div>
        <div class="node-title-block">
          <h3 class="node-title">${escapeHtml(node.fileRef.name)}</h3>
          <p class="node-subtitle">${escapeHtml(previewBadge)}</p>
        </div>
        <span class="meta-chip node-status">${missing ? "缺失" : "已连"}</span>
      </div>
      ${imagePreview}
      <div class="node-body">
        <div class="meta-row">
          <span class="meta-chip">${formatBytes(node.fileRef.size)}</span>
          <span class="meta-chip">${escapeHtml((node.fileRef.ext || "file").toUpperCase())}</span>
          <span class="meta-chip">${escapeHtml(visual.label)}</span>
        </div>
        <p class="node-handle-tip">拖右下角连线点建立关系</p>
      </div>
      <button class="node-anchor" type="button" title="从这个文件开始连线">+</button>
    `;
  }

  function renderEdges() {
    refs.edgeLayer.innerHTML = "";
    refs.edgeLayer.setAttribute("width", String(refs.workspace.clientWidth));
    refs.edgeLayer.setAttribute("height", String(refs.workspace.clientHeight));
    refs.edgeLayer.setAttribute("viewBox", `0 0 ${refs.workspace.clientWidth} ${refs.workspace.clientHeight}`);

    state.edges.forEach((edge) => {
      const fromNode = findNode(edge.from);
      const toNode = findNode(edge.to);
      if (!fromNode || !toNode) {
        return;
      }
      const anchor = computeEdgeAnchors(fromNode, toNode);
      const path = makeCurve(anchor.start, anchor.end);
      const mid = {
        x: (anchor.start.x + anchor.end.x) / 2,
        y: (anchor.start.y + anchor.end.y) / 2,
      };
      const selected = edge.id === state.selectedEdgeId;
      const multiSelected = state.selectedEdgeIds.includes(edge.id);
      const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
      group.innerHTML = `
        <path class="edge-path ${selected || multiSelected ? "is-selected" : ""}" d="${path}" style="stroke:${escapeHtml(edge.color)}"></path>
        <path class="edge-flow ${selected || multiSelected ? "is-selected" : ""}" d="${path}" style="stroke:${selected || multiSelected ? 'rgba(255, 200, 180, 0.9)' : 'rgba(255, 255, 255, 0.9)'}"></path>
        <path class="edge-hitbox" d="${path}" data-edge-id="${edge.id}"></path>
        ${edge.label ? `<text class="edge-label" x="${mid.x}" y="${mid.y}">${escapeHtml(edge.label)}</text>` : ""}
      `;
      refs.edgeLayer.appendChild(group);
    });

    if (state.dragState?.type === "connect-edge") {
      const fromNode = findNode(state.dragState.fromId);
      if (!fromNode) {
        return;
      }
      const fromBox = getNodeScreenBox(fromNode);
      const rect = refs.workspace.getBoundingClientRect();
      const start = {
        x: fromBox.x + fromBox.width,
        y: fromBox.y + fromBox.height / 2,
      };
      const end = {
        x: state.dragState.currentClientX - rect.left,
        y: state.dragState.currentClientY - rect.top,
      };
      const ghost = document.createElementNS("http://www.w3.org/2000/svg", "path");
      ghost.setAttribute("class", "edge-path");
      ghost.setAttribute("d", makeCurve(start, end));
      ghost.setAttribute("stroke-dasharray", "8 8");
      ghost.setAttribute("opacity", "0.72");
      refs.edgeLayer.appendChild(ghost);
    }
  }

  function renderMinimap() {
    const layout = getMinimapLayout();
    refs.minimap.classList.toggle("is-hidden", !layout);
    if (!layout) {
      refs.minimapContent.innerHTML = "";
      refs.minimapMeta.textContent = "0 节点";
      return;
    }

    refs.minimapMeta.textContent = `${state.nodes.length} 节点`;
    refs.minimapContent.innerHTML = "";

    state.nodes.forEach((node) => {
      const marker = document.createElement("div");
      const rect = projectWorldRectToMinimap(
        { x: node.x, y: node.y, width: node.width, height: node.height },
        layout
      );
      marker.className = [
        "minimap-node",
        `type-${node.kind}`,
        state.runtimeFiles.has(node.id) ? "" : "is-missing",
      ]
        .filter(Boolean)
        .join(" ");
      marker.style.left = `${rect.x}px`;
      marker.style.top = `${rect.y}px`;
      marker.style.width = `${Math.max(8, rect.width)}px`;
      marker.style.height = `${Math.max(8, rect.height)}px`;
      refs.minimapContent.appendChild(marker);
    });

    const viewportWorldRect = getViewportWorldRect();
    const viewportRect = projectWorldRectToMinimap(viewportWorldRect, layout);
    refs.minimapViewport.style.left = `${viewportRect.x}px`;
    refs.minimapViewport.style.top = `${viewportRect.y}px`;
    refs.minimapViewport.style.width = `${Math.max(20, viewportRect.width)}px`;
    refs.minimapViewport.style.height = `${Math.max(20, viewportRect.height)}px`;
  }

  function computeEdgeAnchors(fromNode, toNode) {
    const from = getNodeScreenBox(fromNode);
    const to = getNodeScreenBox(toNode);
    const fromCenter = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
    const toCenter = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
    const deltaX = toCenter.x - fromCenter.x;
    const deltaY = toCenter.y - fromCenter.y;

    if (Math.abs(deltaX) > Math.abs(deltaY)) {
      return {
        start: {
          x: deltaX >= 0 ? from.x + from.width : from.x,
          y: fromCenter.y,
        },
        end: {
          x: deltaX >= 0 ? to.x : to.x + to.width,
          y: toCenter.y,
        },
      };
    }

    return {
      start: {
        x: fromCenter.x,
        y: deltaY >= 0 ? from.y + from.height : from.y,
      },
      end: {
        x: toCenter.x,
        y: deltaY >= 0 ? to.y : to.y + to.height,
      },
    };
  }

  function makeCurve(start, end) {
    const offset = Math.max(48, Math.abs(end.x - start.x) * 0.45, Math.abs(end.y - start.y) * 0.3);
    if (Math.abs(end.x - start.x) > Math.abs(end.y - start.y)) {
      const control1 = { x: start.x + (end.x > start.x ? offset : -offset), y: start.y };
      const control2 = { x: end.x - (end.x > start.x ? offset : -offset), y: end.y };
      return `M ${start.x} ${start.y} C ${control1.x} ${control1.y}, ${control2.x} ${control2.y}, ${end.x} ${end.y}`;
    }
    const control1 = { x: start.x, y: start.y + (end.y > start.y ? offset : -offset) };
    const control2 = { x: end.x, y: end.y - (end.y > start.y ? offset : -offset) };
    return `M ${start.x} ${start.y} C ${control1.x} ${control1.y}, ${control2.x} ${control2.y}, ${end.x} ${end.y}`;
  }

  function renderSidepanel() {
    const selectedNode = findNode(state.selectedNodeId);
    const selectedEdge = findEdge(state.selectedEdgeId);
    refs.sidepanelBody.classList.remove("is-split");
    refs.sidepanelTitle.textContent = selectedNode
      ? selectedNode.kind === "file"
        ? selectedNode.fileRef.name
        : selectedNode.title || "文本节点"
      : selectedEdge
        ? "连线设置"
        : "白板总览";

    if (selectedNode) {
      if (selectedNode.kind === "file") {
        renderFileSidepanel(selectedNode);
      } else {
        renderTextSidepanel(selectedNode);
      }
      return;
    }

    if (selectedEdge) {
      renderEdgeSidepanel(selectedEdge);
      return;
    }

    renderBoardSidepanel();
  }

  function renderBoardSidepanel() {
    const missingNodes = getMissingFileNodes();
    refs.sidepanelBody.innerHTML = `
      <section class="panel-section">
        <h3 class="panel-title">白板总览</h3>
        <div class="panel-card">
          <div class="summary-grid">
            <div class="summary-card">
              <strong>${state.nodes.length}</strong>
              <span>节点总数</span>
            </div>
            <div class="summary-card">
              <strong>${state.edges.length}</strong>
              <span>连线总数</span>
            </div>
            <div class="summary-card">
              <strong>${state.nodes.filter((node) => node.kind === "file").length}</strong>
              <span>文件节点</span>
            </div>
            <div class="summary-card">
              <strong>${missingNodes.length}</strong>
              <span>缺失文件</span>
            </div>
          </div>
          <div class="panel-actions">
            <button class="button button-secondary" id="overviewAddFilesBtn" type="button">继续加文件</button>
            <button class="button button-secondary" id="overviewTextBtn" type="button">新建文本</button>
            <button class="button button-secondary" id="overviewMatchBtn" type="button">批量恢复</button>
            <button class="button button-secondary" id="overviewResetBtn" type="button">重置视图</button>
          </div>
        </div>
      </section>

      <section class="panel-section">
        <h3 class="panel-title">使用提醒</h3>
        <div class="panel-card">
          <ul class="meta-list">
            <li><strong>拖拽</strong>：支持任何格式进入白板作为节点</li>
            <li><strong>预览</strong>：选中文件后按空格展开或收起右侧预览</li>
            <li><strong>连线</strong>：拖动节点右下角的连线点到另一个节点</li>
            <li><strong>导出</strong>：仅导出布局和文件引用信息，不导出源文件本体</li>
            <li><strong>小地图</strong>：右下角可快速跳转到任意区域</li>
          </ul>
        </div>
      </section>

      <section class="panel-section">
        <h3 class="panel-title">缺失文件</h3>
        <div class="panel-card">
          ${
            missingNodes.length
              ? `
            <div class="missing-list">
              ${missingNodes
                .slice(0, 12)
                .map(
                  (node) => `
                    <div class="missing-item">
                      <div class="missing-item-copy">
                        <p class="missing-item-title">${escapeHtml(node.fileRef.name)}</p>
                        <p class="missing-item-meta">${escapeHtml(
                          (node.fileRef.ext || "file").toUpperCase()
                        )} · ${formatBytes(node.fileRef.size)}</p>
                      </div>
                      <button class="linkish-button" type="button" data-focus-node-id="${node.id}">定位</button>
                    </div>
                  `
                )
                .join("")}
            </div>
          `
              : `<p class="panel-muted">当前没有缺失文件。导入配置后如果本地路径变化，可以回到这里做批量重绑。</p>`
          }
        </div>
      </section>
    `;

    const addFilesBtn = document.getElementById("overviewAddFilesBtn");
    const addTextBtn = document.getElementById("overviewTextBtn");
    const matchBtn = document.getElementById("overviewMatchBtn");
    const resetBtn = document.getElementById("overviewResetBtn");
    addFilesBtn?.addEventListener("click", () => openAssetPicker("add", true));
    addTextBtn?.addEventListener("click", () => addTextNodeAtViewportCenter());
    matchBtn?.addEventListener("click", () => openAssetPicker("match", true));
    resetBtn?.addEventListener("click", resetView);
    document.querySelectorAll("[data-focus-node-id]").forEach((button) => {
      button.addEventListener("click", () => {
        focusNode(button.getAttribute("data-focus-node-id"));
      });
    });
  }

  function renderTextSidepanel(node) {
    refs.sidepanelBody.classList.remove("is-split");
    refs.sidepanelBody.innerHTML = `
      <section class="panel-section">
        <h3 class="panel-title">文本内容</h3>
        <div class="panel-grid">
          <label>
            <span class="field-label">标题</span>
            <input class="field-input" id="textTitleInput" value="${escapeAttribute(node.title || "")}" />
          </label>
          <label>
            <span class="field-label">正文</span>
            <textarea class="field-textarea" id="textContentInput">${escapeHtml(node.content || "")}</textarea>
          </label>
          <label>
            <span class="field-label">备注</span>
            <textarea class="field-textarea" id="textNoteInput">${escapeHtml(node.note || "")}</textarea>
          </label>
        </div>
      </section>

      <section class="panel-section">
        <h3 class="panel-title">节点信息</h3>
        <div class="panel-card">
          <ul class="meta-list">
            <li><strong>ID</strong>：${escapeHtml(node.id)}</li>
            <li><strong>坐标</strong>：${Math.round(node.x)}, ${Math.round(node.y)}</li>
            <li><strong>尺寸</strong>：${Math.round(node.width)} × ${Math.round(node.height)}</li>
          </ul>
        </div>
      </section>
    `;

    const titleInput = document.getElementById("textTitleInput");
    const contentInput = document.getElementById("textContentInput");
    const noteInput = document.getElementById("textNoteInput");

    titleInput.addEventListener("input", () => {
      node.title = titleInput.value;
      persistSoon();
      refs.sidepanelTitle.textContent = node.title || "文本节点";
      renderNodes();
      renderStatus();
    });
    contentInput.addEventListener("input", () => {
      node.content = contentInput.value;
      persistSoon();
      renderNodes();
    });
    noteInput.addEventListener("input", () => {
      node.note = noteInput.value;
      persistSoon();
    });
  }

  function renderFileSidepanel(node) {
    const attached = state.runtimeFiles.has(node.id);
    const fileMeta = node.fileRef;
    const hasFullPath = !!(fileMeta.fullPath && fileMeta.fullPath.length > 0);
    const inElectron = isElectron();
    
    refs.sidepanelBody.classList.add("is-split");
    refs.sidepanelBody.innerHTML = `
      <div class="file-inspector">
        <div class="file-preview-pane">
          <section class="panel-section">
            <h3 class="panel-title">文件预览</h3>
            <div class="panel-card">
              <div class="preview-slot" id="previewSlot">
                <p class="preview-empty-copy">${state.previewOpen ? "正在准备预览..." : "预览已关闭，按空格或右上角按钮开启。"}</p>
              </div>
              <div class="panel-actions">
                <button class="button button-secondary" id="relinkBtn" type="button">${attached ? "替换文件" : "绑定文件"}</button>
                <button class="button button-secondary" id="tryRecoverBtn" type="button">尝试恢复</button>
                <button class="button button-secondary" id="openRawBtn" type="button" ${attached ? "" : "disabled"}>打开文件</button>
              </div>
            </div>
          </section>
        </div>

        <div class="preview-resizer" id="previewResizer" title="拖动调整预览高度"></div>

        <div class="file-detail-pane">
          <section class="panel-section">
            <h3 class="panel-title">文件信息</h3>
            <div class="panel-card">
              <ul class="meta-list">
                <li><strong>文件名</strong>：${escapeHtml(fileMeta.name)}</li>
                <li><strong>格式</strong>：${escapeHtml((fileMeta.ext || "file").toUpperCase())}</li>
                <li><strong>大小</strong>：${formatBytes(fileMeta.size)}</li>
                <li><strong>修改时间</strong>：${formatTime(fileMeta.lastModified)}</li>
                <li><strong>预览能力</strong>：${escapeHtml(getPreviewBadge(fileMeta.previewKind))}</li>
                <li><strong>绑定状态</strong>：${attached ? "已连接当前浏览器会话中的本地文件" : "配置已在，正在尝试自动恢复"}</li>
              </ul>
            </div>
          </section>

          <section class="panel-section">
            <h3 class="panel-title">本地路径</h3>
            <div class="panel-card">
              ${hasFullPath ? `
                <div class="path-display path-display-full">${escapeHtml(fileMeta.fullPath)}</div>
                <p class="path-note">完整本地路径</p>
              ` : `
                <div class="path-display">${escapeHtml(fileMeta.pathHint || "浏览器无法获取本地路径")}</div>
                <p class="path-note">${fileMeta.pathHint ? "以上为拖入文件时的路径提示，可能不完整" : "由于浏览器安全限制，无法获取完整的本地文件路径"}</p>
              `}
              <div class="panel-actions">
                ${inElectron ? `
                  <button class="button button-primary" id="openFolderBtn" type="button" ${hasFullPath ? "" : "disabled"}>打开所在文件夹</button>
                ` : ""}
                <button class="button button-secondary" id="copyPathBtn" type="button" ${hasFullPath || fileMeta.pathHint ? "" : "disabled"}>复制路径</button>
                <button class="button button-secondary" id="focusNodeBtn" type="button">定位节点</button>
              </div>
            </div>
          </section>

          <section class="panel-section">
            <h3 class="panel-title">备注</h3>
            <div class="panel-card">
              <label>
                <span class="field-label">文件备注</span>
                <textarea class="field-textarea" id="fileNoteInput">${escapeHtml(node.note || "")}</textarea>
              </label>
            </div>
          </section>
        </div>
      </div>
    `;

    const previewSlot = document.getElementById("previewSlot");
    const noteInput = document.getElementById("fileNoteInput");
    const relinkBtn = document.getElementById("relinkBtn");
    const tryRecoverBtn = document.getElementById("tryRecoverBtn");
    const openRawBtn = document.getElementById("openRawBtn");
    const copyPathBtn = document.getElementById("copyPathBtn");
    const focusNodeBtn = document.getElementById("focusNodeBtn");
    const previewResizer = document.getElementById("previewResizer");
    const openFolderBtn = document.getElementById("openFolderBtn");

    noteInput.addEventListener("input", () => {
      node.note = noteInput.value;
      persistSoon();
    });

    relinkBtn.addEventListener("click", () => {
      state.pendingRelinkNodeId = node.id;
      openAssetPicker("replace-current", false);
    });

    tryRecoverBtn.addEventListener("click", async () => {
      const restored = await restoreSingleNodeFile(node.id);
      setHint(restored ? "已尝试恢复当前文件" : "没有找到当前文件的本地恢复线索");
    });

    openRawBtn.addEventListener("click", () => {
      const file = resolveRuntimeFile(node.id);
      if (!file) {
        return;
      }
      const url = ensureObjectUrl(node.id, file);
      window.open(url, "_blank");
    });

    if (openFolderBtn) {
      openFolderBtn.addEventListener("click", async () => {
        const filePath = fileMeta.fullPath;
        const fileName = fileMeta.name;
        
        // 尝试使用完整路径
        if (filePath) {
          try {
            const result = await window.electronAPI.showItemInFolder(filePath);
            if (result.success) {
              setHint("已在文件夹中定位文件");
              return;
            }
          } catch (error) {
            console.error(error);
          }
        }
        
        // 如果没有完整路径或失败，尝试通过文件名查找
        try {
          const result = await window.electronAPI.openFolderOfFile(fileName);
          if (result.success) {
            setHint("已在文件夹中定位文件");
            // 如果获取到路径，保存下来
            if (result.path) {
              node.fileRef.fullPath = result.path;
              if (window.electronAPI.saveFilePath) {
                window.electronAPI.saveFilePath(node.id, result.path);
              }
              persistSoon();
            }
            return;
          }
        } catch (error) {
          console.error(error);
        }
        
        setHint("无法打开文件夹，请确保文件已正确拖入");
      });
    }

    copyPathBtn?.addEventListener("click", async () => {
      const pathToCopy = fileMeta.fullPath || fileMeta.pathHint;
      if (!pathToCopy) {
        return;
      }
      try {
        if (inElectron) {
          const result = await window.electronAPI.copyToClipboard(pathToCopy);
          if (result.success) {
            setHint("完整路径已复制到剪贴板");
          } else {
            setHint("复制失败");
          }
        } else {
          await navigator.clipboard.writeText(pathToCopy);
          setHint("路径已复制");
        }
      } catch (error) {
        console.error(error);
        setHint("复制失败");
      }
    });

    focusNodeBtn.addEventListener("click", () => {
      focusNode(node.id);
    });

    previewResizer.addEventListener("pointerdown", handlePreviewResizerPointerDown);

    if (!state.previewOpen) {
      previewSlot.innerHTML = `<p class="preview-empty-copy">预览已关闭，按空格或点击右上角按钮可重新展开。</p>`;
      return;
    }

    loadFilePreview(node, previewSlot);
  }

  function renderEdgeSidepanel(edge) {
    refs.sidepanelBody.classList.remove("is-split");
    refs.sidepanelBody.innerHTML = `
      <section class="panel-section">
        <h3 class="panel-title">连线设置</h3>
        <div class="panel-grid">
          <label>
            <span class="field-label">标签</span>
            <input class="field-input" id="edgeLabelInput" value="${escapeAttribute(edge.label || "")}" />
          </label>
          <label>
            <span class="field-label">颜色</span>
            <input class="field-input" id="edgeColorInput" type="color" value="${escapeAttribute(edge.color || "#54756d")}" />
          </label>
        </div>
      </section>

      <section class="panel-section">
        <div class="panel-card">
          <ul class="meta-list">
            <li><strong>起点</strong>：${escapeHtml(edge.from)}</li>
            <li><strong>终点</strong>：${escapeHtml(edge.to)}</li>
          </ul>
        </div>
      </section>
    `;

    const labelInput = document.getElementById("edgeLabelInput");
    const colorInput = document.getElementById("edgeColorInput");
    labelInput.addEventListener("input", () => {
      edge.label = labelInput.value;
      persistSoon();
      renderEdges();
    });
    colorInput.addEventListener("input", () => {
      edge.color = colorInput.value;
      persistSoon();
      renderEdges();
    });
  }

  async function loadFilePreview(node, previewSlot) {
    const previewToken = ++state.previewRequestId;
    const file = resolveRuntimeFile(node.id);
    if (!file) {
      previewSlot.innerHTML = `
        <div>
          <p class="preview-empty-copy">这个文件节点已经存在于白板配置中，但当前浏览器会话里没有拿到本地文件实体。</p>
          <p class="preview-empty-copy">点击“绑定文件”后重新选择本地文件，即可恢复预览。</p>
        </div>
      `;
      return;
    }

    previewSlot.innerHTML = `<p class="preview-empty-copy">正在加载 ${escapeHtml(file.name)} 的预览...</p>`;

    try {
      const preview = await buildPreview(node.id, file, node.fileRef.previewKind);
      if (previewToken !== state.previewRequestId || state.selectedNodeId !== node.id) {
        return;
      }
      renderPreviewContent(previewSlot, preview);
    } catch (error) {
      console.error(error);
      previewSlot.innerHTML = `<p class="preview-empty-copy">这个文件已绑定，但浏览器无法预览该格式。你仍然可以把它当作节点连线和演示。</p>`;
    }
  }

  function renderPreviewContent(slot, preview) {
    const selectedNodeId = state.selectedNodeId;
    if (preview.type === "image") {
      slot.innerHTML = "";
      const image = document.createElement("img");
      image.alt = "文件预览";
      image.src = preview.url;
      slot.appendChild(image);
      return;
    }

    if (preview.type === "pdf") {
      slot.innerHTML = `<iframe title="PDF 预览" src="${escapeAttribute(preview.url)}"></iframe>`;
      return;
    }

    if (preview.type === "video") {
      slot.innerHTML = `<video controls src="${escapeAttribute(preview.url)}"></video>`;
      return;
    }

    if (preview.type === "audio") {
      slot.innerHTML = `<audio controls src="${escapeAttribute(preview.url)}"></audio>`;
      return;
    }

    if (preview.type === "text") {
      slot.innerHTML = `<div class="preview-scroll-host"><pre>${escapeHtml(preview.content)}</pre></div>`;
      restorePreviewScroll(selectedNodeId, slot);
      return;
    }

    if (preview.type === "html") {
      slot.innerHTML = `<div class="preview-scroll-host"><div class="doc-preview">${preview.content}</div></div>`;
      restorePreviewScroll(selectedNodeId, slot);
      return;
    }

    if (preview.type === "sheet") {
      slot.innerHTML = `<div class="preview-scroll-host"><div class="sheet-preview">${preview.content}</div></div>`;
      restorePreviewScroll(selectedNodeId, slot);
      return;
    }

    slot.innerHTML = `<p class="preview-empty-copy">${escapeHtml(preview.content || "暂不支持浏览器预览")}</p>`;
  }

  async function buildPreview(nodeId, file, previewKind) {
    const entry = state.runtimeFiles.get(nodeId);
    if (entry?.previewCache) {
      return entry.previewCache;
    }

    if (previewKind === "image" || previewKind === "pdf" || previewKind === "video" || previewKind === "audio") {
      const preview = {
        type: previewKind,
        url: ensureObjectUrl(nodeId, file),
      };
      if (entry) {
        entry.previewCache = preview;
      }
      return preview;
    }

    if (previewKind === "text") {
      const text = await file.text();
      const preview = {
        type: "text",
        content: text.length > 240000 ? `${text.slice(0, 240000)}\n\n...内容过长，已截断预览` : text,
      };
      if (entry) {
        entry.previewCache = preview;
      }
      return preview;
    }

    if (previewKind === "html") {
      const content = await file.text();
      const preview = { type: "html", content };
      if (entry) {
        entry.previewCache = preview;
      }
      return preview;
    }

    if (previewKind === "docx") {
      const html = await convertDocxToHtml(file);
      const preview = { type: "html", content: html };
      if (entry) {
        entry.previewCache = preview;
      }
      return preview;
    }

    if (previewKind === "slides") {
      const html = await convertPresentationToHtml(file);
      const preview = { type: "html", content: html };
      if (entry) {
        entry.previewCache = preview;
      }
      return preview;
    }

    if (previewKind === "spreadsheet") {
      const html = await convertSpreadsheetToHtml(file);
      const preview = { type: "sheet", content: html };
      if (entry) {
        entry.previewCache = preview;
      }
      return preview;
    }

    const preview = {
      type: "placeholder",
      content: "当前格式已经入板，但右侧仅展示元信息。你仍可继续连线、备注和演示。",
    };
    if (entry) {
      entry.previewCache = preview;
    }
    return preview;
  }

  async function convertDocxToHtml(file) {
    const arrayBuffer = await file.arrayBuffer();
    const zip = await unzipEntries(arrayBuffer);
    const documentXml = zip.get("word/document.xml");
    if (!documentXml) {
      throw new Error("DOCX parse failed");
    }
    const xmlText = decodeUtf8(documentXml);
    const parser = new DOMParser();
    const xml = parser.parseFromString(xmlText, "application/xml");
    const paragraphs = Array.from(xml.getElementsByTagName("w:p")).map((paragraph) => {
      const texts = Array.from(paragraph.getElementsByTagName("w:t")).map((textNode) => textNode.textContent || "");
      return texts.join("");
    });
    const html = paragraphs
      .filter((paragraph) => paragraph.trim())
      .slice(0, 80)
      .map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`)
      .join("");
    return html || "<p>文档里没有可提取的正文内容。</p>";
  }

  async function convertSpreadsheetToHtml(file) {
    const arrayBuffer = await file.arrayBuffer();
    if ((file.name || "").toLowerCase().endsWith(".csv")) {
      const text = decodeUtf8(new Uint8Array(arrayBuffer));
      return csvToHtml(text);
    }

    const zip = await unzipEntries(arrayBuffer);
    const workbookXml = zip.get("xl/workbook.xml");
    const relsXml = zip.get("xl/_rels/workbook.xml.rels");
    if (!workbookXml || !relsXml) {
      throw new Error("Spreadsheet parse failed");
    }

    const parser = new DOMParser();
    const workbook = parser.parseFromString(decodeUtf8(workbookXml), "application/xml");
    const rels = parser.parseFromString(decodeUtf8(relsXml), "application/xml");
    const sharedStringsXml = zip.get("xl/sharedStrings.xml");
    const sharedStrings = sharedStringsXml ? parseSharedStrings(parser.parseFromString(decodeUtf8(sharedStringsXml), "application/xml")) : [];

    const firstSheet = workbook.getElementsByTagName("sheet")[0];
    if (!firstSheet) {
      return "<p>工作簿中没有工作表。</p>";
    }
    const relationshipId = firstSheet.getAttribute("r:id");
    const relNode = Array.from(rels.getElementsByTagName("Relationship")).find(
      (node) => node.getAttribute("Id") === relationshipId
    );
    if (!relNode) {
      throw new Error("Sheet relationship missing");
    }
    const target = relNode.getAttribute("Target") || "";
    const sheetPath = `xl/${target.replace(/^\/+/, "").replace(/^xl\//, "")}`;
    const sheetXml = zip.get(sheetPath);
    if (!sheetXml) {
      throw new Error("Sheet xml missing");
    }
    return sheetXmlToHtml(parser.parseFromString(decodeUtf8(sheetXml), "application/xml"), sharedStrings);
  }

  async function convertPresentationToHtml(file) {
    const extension = getFileExtension(file.name);
    if (extension !== "pptx") {
      return "<p>旧版 PPT 可以入板和连线，但当前原型暂不支持直接提取内容预览。</p>";
    }

    const arrayBuffer = await file.arrayBuffer();
    const zip = await unzipEntries(arrayBuffer);
    const slideEntries = Array.from(zip.keys())
      .filter((path) => /^ppt\/slides\/slide\d+\.xml$/i.test(path))
      .sort((left, right) => extractTrailingNumber(left) - extractTrailingNumber(right));

    if (!slideEntries.length) {
      throw new Error("Presentation slides missing");
    }

    const parser = new DOMParser();
    const slides = slideEntries.slice(0, 20).map((path) => {
      const xml = parser.parseFromString(decodeUtf8(zip.get(path)), "application/xml");
      const texts = Array.from(xml.getElementsByTagName("a:t"))
        .map((node) => (node.textContent || "").trim())
        .filter(Boolean);
      return texts;
    });

    const html = slides
      .map((texts, index) => {
        const body = texts.length
          ? texts.slice(0, 14).map((text) => `<p>${escapeHtml(text)}</p>`).join("")
          : "<p>这一页没有可提取的文字内容。</p>";
        return `<section><h4>第 ${index + 1} 页</h4>${body}</section>`;
      })
      .join("");

    return html || "<p>没有提取到幻灯片文字内容。</p>";
  }

  function parseSharedStrings(xml) {
    return Array.from(xml.getElementsByTagName("si")).map((item) => {
      const texts = Array.from(item.getElementsByTagName("t")).map((node) => node.textContent || "");
      return texts.join("");
    });
  }

  function sheetXmlToHtml(sheetXml, sharedStrings) {
    const rows = Array.from(sheetXml.getElementsByTagName("row")).slice(0, 30);
    const columns = [];
    const tableRows = rows.map((row) => {
      const cells = Array.from(row.getElementsByTagName("c")).map((cell) => {
        const reference = cell.getAttribute("r") || "";
        const columnName = reference.replace(/[0-9]/g, "");
        if (columnName && !columns.includes(columnName)) {
          columns.push(columnName);
        }
        const type = cell.getAttribute("t");
        const valueNode = cell.getElementsByTagName("v")[0];
        const inlineNode = cell.getElementsByTagName("t")[0];
        let value = valueNode ? valueNode.textContent || "" : inlineNode ? inlineNode.textContent || "" : "";
        if (type === "s") {
          value = sharedStrings[Number(value)] || "";
        }
        return {
          columnName,
          value,
        };
      });
      const lookup = new Map(cells.map((cell) => [cell.columnName, cell.value]));
      return columns.map((columnName) => escapeHtml(lookup.get(columnName) || ""));
    });

    const header = columns.length
      ? `<tr>${columns.map((column) => `<th>${escapeHtml(column)}</th>`).join("")}</tr>`
      : "";

    const body = tableRows.length
      ? tableRows
          .map((row) => `<tr>${row.map((value) => `<td>${value}</td>`).join("")}</tr>`)
          .join("")
      : `<tr><td>工作表为空</td></tr>`;

    return `<table>${header}${body}</table>`;
  }

  function csvToHtml(text) {
    const rows = text
      .split(/\r?\n/)
      .filter(Boolean)
      .slice(0, 30)
      .map((line) => line.split(","));
    if (!rows.length) {
      return "<p>CSV 文件为空。</p>";
    }
    return `<table>${rows
      .map((row, rowIndex) => {
        const cellTag = rowIndex === 0 ? "th" : "td";
        return `<tr>${row.map((cell) => `<${cellTag}>${escapeHtml(cell.trim())}</${cellTag}>`).join("")}</tr>`;
      })
      .join("")}</table>`;
  }

  async function unzipEntries(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const entries = new Map();
    let cursor = 0;

    while (cursor + 30 <= bytes.length) {
      const signature = readUint32(bytes, cursor);
      if (signature !== 0x04034b50) {
        break;
      }
      const compressionMethod = readUint16(bytes, cursor + 8);
      const compressedSize = readUint32(bytes, cursor + 18);
      const fileNameLength = readUint16(bytes, cursor + 26);
      const extraLength = readUint16(bytes, cursor + 28);
      const fileNameBytes = bytes.slice(cursor + 30, cursor + 30 + fileNameLength);
      const fileName = decodeUtf8(fileNameBytes);
      const dataStart = cursor + 30 + fileNameLength + extraLength;
      const dataEnd = dataStart + compressedSize;
      const fileBytes = bytes.slice(dataStart, dataEnd);

      if (compressionMethod === 0) {
        entries.set(fileName, fileBytes);
      } else if (compressionMethod === 8) {
        const stream = new DecompressionStream("deflate-raw");
        const inflated = await new Response(new Blob([fileBytes]).stream().pipeThrough(stream)).arrayBuffer();
        entries.set(fileName, new Uint8Array(inflated));
      }

      cursor = dataEnd;
    }

    return entries;
  }

  function readUint16(bytes, offset) {
    return bytes[offset] | (bytes[offset + 1] << 8);
  }

  function readUint32(bytes, offset) {
    return (
      bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)
    ) >>> 0;
  }

  function renderStatus() {
    const missingCount = getMissingFileNodes().length;
    refs.emptyState.classList.toggle("is-hidden", state.nodes.length > 0);
    refs.selectionStatus.textContent = getSelectionLabel();
    refs.boardStatus.textContent = `${state.nodes.length} 个节点 · ${state.edges.length} 条连线`;
    refs.zoomStatus.textContent = `${Math.round(state.view.scale * 100)}%`;
    refs.missingIndicator.textContent = `缺失文件：${missingCount}`;
    refs.hintStatus.textContent = state.statusHint;
    refs.togglePreviewBtn.textContent = state.previewOpen ? "预览开" : "预览关";
  }

  function getSelectionLabel() {
    if (state.selectedNodeId) {
      const node = findNode(state.selectedNodeId);
      if (!node) {
        return "未选中";
      }
      return node.kind === "file" ? `文件：${node.fileRef.name}` : `文本：${node.title || "文本节点"}`;
    }
    if (state.selectedEdgeId) {
      return "已选中连线";
    }
    return "未选中";
  }

  function setSaveStatus(message) {
    refs.saveStatus.textContent = message;
  }

  function setHint(message) {
    state.statusHint = message;
    refs.hintStatus.textContent = message;
  }

  function loadLayoutPreferences() {
    try {
      const raw = window.localStorage.getItem(LAYOUT_KEY);
      if (!raw) {
        return;
      }
      const parsed = JSON.parse(raw);
      state.sidePanelWidth = clamp(Number(parsed.sidePanelWidth) || DEFAULT_SIDEBAR_WIDTH, 360, 760);
      state.previewPanelHeight = clamp(Number(parsed.previewPanelHeight) || DEFAULT_PREVIEW_HEIGHT, 220, 720);
    } catch (error) {
      console.error(error);
    }
  }

  function persistLayoutPreferences() {
    try {
      window.localStorage.setItem(
        LAYOUT_KEY,
        JSON.stringify({
          sidePanelWidth: state.sidePanelWidth,
          previewPanelHeight: state.previewPanelHeight,
        })
      );
    } catch (error) {
      console.error(error);
    }
  }

  function applyLayoutPreferences() {
    document.documentElement.style.setProperty("--sidebar-width", `${state.sidePanelWidth}px`);
    document.documentElement.style.setProperty("--preview-panel-height", `${state.previewPanelHeight}px`);
  }

  function handlePanelResizerPointerDown(event) {
    event.preventDefault();
    refs.panelResizer.classList.add("is-active");
    state.dragState = {
      type: "resize-sidebar",
      startClientX: event.clientX,
      startWidth: state.sidePanelWidth,
    };
  }

  function handlePreviewResizerPointerDown(event) {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.classList.add("is-active");
    state.dragState = {
      type: "resize-preview",
      startClientY: event.clientY,
      startHeight: state.previewPanelHeight,
    };
  }

  function getInspectorSignature() {
    const selectedNode = findNode(state.selectedNodeId);
    const selectedEdge = findEdge(state.selectedEdgeId);
    if (selectedNode) {
      if (selectedNode.kind === "file") {
        return JSON.stringify({
          type: "file",
          id: selectedNode.id,
          assetId: selectedNode.fileRef.assetId || "",
          attached: state.runtimeFiles.has(selectedNode.id),
          previewOpen: state.previewOpen,
          fileName: selectedNode.fileRef.name,
          pathHint: selectedNode.fileRef.pathHint || "",
          fullPath: selectedNode.fileRef.fullPath || "",
        });
      }
      return JSON.stringify({
        type: "text",
        id: selectedNode.id,
        title: selectedNode.title || "",
      });
    }
    if (selectedEdge) {
      return JSON.stringify({
        type: "edge",
        id: selectedEdge.id,
        label: selectedEdge.label || "",
        color: selectedEdge.color || "",
      });
    }
    return JSON.stringify({
      type: "overview",
      nodeCount: state.nodes.length,
      edgeCount: state.edges.length,
      missingCount: getMissingFileNodes().length,
    });
  }

  function getMissingFileNodes() {
    return state.nodes.filter((node) => node.kind === "file" && !state.runtimeFiles.has(node.id));
  }

  function focusNode(nodeId) {
    const node = findNode(nodeId);
    if (!node) {
      return;
    }
    const rect = refs.workspace.getBoundingClientRect();
    state.view.x = rect.width / 2 - (node.x + node.width / 2) * state.view.scale;
    state.view.y = rect.height / 2 - (node.y + node.height / 2) * state.view.scale;
    state.selectedNodeId = node.id;
    state.selectedEdgeId = null;
    render(true);
  }

  async function restoreCurrentBoardFiles(source) {
    let restored = 0;
    for (const node of state.nodes) {
      if (node.kind !== "file" || state.runtimeFiles.has(node.id)) {
        continue;
      }
      const asset = await resolveAssetForRef(node.fileRef);
      if (!asset) {
        continue;
      }
      attachFileToNode(node.id, asset, {
        assetId: node.fileRef.assetId,
        relativePath: node.fileRef.relativePath || asset.relativePath || "",
      });
      restored += 1;
    }

    if (restored) {
      render(true);
      setHint(source === "import" ? `配置已导入，已自动恢复 ${restored} 个文件` : `已自动恢复 ${restored} 个文件`);
      return restored;
    }

    if (source === "import") {
      setHint("配置已导入。未自动恢复的文件可在右侧面板尝试恢复或重新绑定。");
    }
    return 0;
  }

  async function restoreSingleNodeFile(nodeId) {
    const node = findNode(nodeId);
    if (!node || node.kind !== "file") {
      return false;
    }
    const asset = await resolveAssetForRef(node.fileRef);
    if (!asset) {
      return false;
    }
    attachFileToNode(node.id, asset, {
      assetId: node.fileRef.assetId,
      relativePath: node.fileRef.relativePath || asset.relativePath || "",
    });
    persistSoon();
    render(true);
    return true;
  }

  async function resolveAssetForRef(fileRef) {
    console.log("resolveAssetForRef called with fileRef:", fileRef);
    
    if (!fileRef?.assetId) {
      console.log("No assetId, returning null");
      return null;
    }
    
    // 首先在 sessionAssetCache 中查找匹配的文件（优先使用路径信息）
    if (fileRef.pathHint) {
      console.log("Looking for file by pathHint:", fileRef.pathHint);
      for (const [assetId, asset] of sessionAssetCache.entries()) {
        if (matchFileRef(fileRef, asset.file)) {
          console.log("Found matching file by path in cache");
          return asset;
        }
      }
    }
    
    // 尝试通过 assetId 在 sessionAssetCache 中查找
    if (sessionAssetCache.has(fileRef.assetId)) {
      console.log("Found file by assetId in cache");
      return sessionAssetCache.get(fileRef.assetId);
    }
    
    // 在所有缓存项中查找文件名匹配的文件
    console.log("Looking for any matching file in cache by name");
    for (const [assetId, asset] of sessionAssetCache.entries()) {
      if (matchFileRef(fileRef, asset.file)) {
        console.log("Found matching file in cache by name");
        return asset;
      }
    }
    
    // 尝试通过 assetId 从持久化存储加载
    console.log("Trying to load handle by assetId:", fileRef.assetId);
    const handle = await loadPersistedAssetHandle(fileRef.assetId);
    if (handle) {
      try {
        // 检查权限，如果需要则请求权限
        let permission = "granted";
        if (handle.queryPermission) {
          permission = await handle.queryPermission({ mode: "read" });
          if (permission !== "granted" && handle.requestPermission) {
            permission = await handle.requestPermission({ mode: "read" });
          }
        }
        
        if (permission === "granted") {
          const file = await handle.getFile();
          console.log("Got file from handle:", file.name);
          if (matchFileRef(fileRef, file)) {
            const asset = {
              file,
              handle,
              relativePath: fileRef.relativePath || "",
            };
            sessionAssetCache.set(fileRef.assetId, asset);
            console.log("Found matching file by handle");
            return asset;
          }
        } else {
          console.log("Permission denied for handle");
        }
      } catch (error) {
        console.error("Error loading file from handle:", error);
      }
    }
    
    console.log("No matching file found, returning null");
    return null;
  }

  function capturePreviewScroll(nodeId, slot) {
    const host = slot.querySelector(".preview-scroll-host");
    if (!host) {
      return;
    }
    const entry = state.runtimeFiles.get(nodeId);
    if (!entry) {
      return;
    }
    host.addEventListener(
      "scroll",
      () => {
        const current = state.runtimeFiles.get(nodeId);
        if (!current) {
          return;
        }
        current.previewScroll = {
          top: host.scrollTop,
          left: host.scrollLeft,
        };
      },
      { passive: true }
    );
  }

  function restorePreviewScroll(nodeId, slot) {
    const host = slot.querySelector(".preview-scroll-host");
    if (!host) {
      return;
    }
    const entry = state.runtimeFiles.get(nodeId);
    if (entry?.previewScroll) {
      window.requestAnimationFrame(() => {
        host.scrollTop = entry.previewScroll.top || 0;
        host.scrollLeft = entry.previewScroll.left || 0;
      });
    }
    capturePreviewScroll(nodeId, slot);
  }

  function supportsFileHandles() {
    return typeof window.showOpenFilePicker === "function";
  }

  async function extractDroppedAssets(event) {
    const items = Array.from(event.dataTransfer?.items || []);
    if (!items.length) {
      return Array.from(event.dataTransfer?.files || []).map((file) => {
        const electronPath = electronFilePaths.get(file.name);
        return {
          file,
          handle: null,
          relativePath: "",
          fullPath: electronPath || "",
        };
      });
    }

    const assets = [];
    for (const item of items) {
      if (item.kind !== "file") {
        continue;
      }
      const file = item.getAsFile ? item.getAsFile() : null;
      if (!file) {
        continue;
      }
      let handle = null;
      if (typeof item.getAsFileSystemHandle === "function") {
        try {
          const fsHandle = await item.getAsFileSystemHandle();
          if (fsHandle?.kind === "file") {
            handle = fsHandle;
          }
        } catch (error) {
          console.error(error);
        }
      }
      const electronPath = electronFilePaths.get(file.name);
      assets.push({
        file,
        handle,
        relativePath: "",
        fullPath: electronPath || "",
      });
    }
    return assets;
  }

  async function openAssetDb() {
    if (assetDbPromise) {
      return assetDbPromise;
    }
    assetDbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") {
        resolve(null);
        return;
      }
      const request = indexedDB.open(ASSET_DB_NAME, ASSET_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(ASSET_STORE)) {
          db.createObjectStore(ASSET_STORE, { keyPath: "assetId" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return assetDbPromise;
  }

  async function persistAssetHandle(assetId, handle) {
    if (!assetId || !handle) {
      return;
    }
    try {
      const db = await openAssetDb();
      if (!db) {
        return;
      }
      const tx = db.transaction(ASSET_STORE, "readwrite");
      tx.objectStore(ASSET_STORE).put({
        assetId,
        handle,
        updatedAt: Date.now(),
      });
      await waitForTransaction(tx);
      persistedAssetCache.set(assetId, handle);
    } catch (error) {
      console.error(error);
    }
  }

  async function loadPersistedAssetHandle(assetId) {
    if (!assetId) {
      return null;
    }
    if (persistedAssetCache.has(assetId)) {
      return persistedAssetCache.get(assetId);
    }
    try {
      const db = await openAssetDb();
      if (!db) {
        return null;
      }
      const tx = db.transaction(ASSET_STORE, "readonly");
      const request = tx.objectStore(ASSET_STORE).get(assetId);
      const entry = await waitForRequest(request);
      if (entry?.handle) {
        persistedAssetCache.set(assetId, entry.handle);
        return entry.handle;
      }
      return null;
    } catch (error) {
      console.error(error);
      return null;
    }
  }

  function waitForRequest(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function waitForTransaction(transaction) {
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  function getBoardBounds() {
    if (!state.nodes.length) {
      return null;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    state.nodes.forEach((node) => {
      minX = Math.min(minX, node.x);
      minY = Math.min(minY, node.y);
      maxX = Math.max(maxX, node.x + node.width);
      maxY = Math.max(maxY, node.y + node.height);
    });

    const width = Math.max(640, maxX - minX);
    const height = Math.max(480, maxY - minY);
    const padX = width * 0.14;
    const padY = height * 0.14;

    return {
      minX: minX - padX,
      minY: minY - padY,
      width: width + padX * 2,
      height: height + padY * 2,
    };
  }

  function getViewportWorldRect() {
    const rect = refs.workspace.getBoundingClientRect();
    const topLeft = screenToWorld(0, 0);
    return {
      x: topLeft.x,
      y: topLeft.y,
      width: rect.width / state.view.scale,
      height: rect.height / state.view.scale,
    };
  }

  function getMinimapLayout() {
    const bounds = getBoardBounds();
    if (!bounds) {
      return null;
    }
    const stageWidth = refs.minimapContent.clientWidth || 190;
    const stageHeight = refs.minimapContent.clientHeight || 128;
    const scale = Math.min(stageWidth / bounds.width, stageHeight / bounds.height);
    return {
      bounds,
      scale,
      offsetX: (stageWidth - bounds.width * scale) / 2,
      offsetY: (stageHeight - bounds.height * scale) / 2,
      stageWidth,
      stageHeight,
    };
  }

  function projectWorldRectToMinimap(worldRect, layout) {
    return {
      x: layout.offsetX + (worldRect.x - layout.bounds.minX) * layout.scale,
      y: layout.offsetY + (worldRect.y - layout.bounds.minY) * layout.scale,
      width: worldRect.width * layout.scale,
      height: worldRect.height * layout.scale,
    };
  }

  function navigateFromMinimap(event) {
    const layout = getMinimapLayout();
    if (!layout) {
      return;
    }
    const rect = refs.minimapContent.getBoundingClientRect();
    const localX = clamp(event.clientX - rect.left, 0, rect.width);
    const localY = clamp(event.clientY - rect.top, 0, rect.height);
    const worldX = layout.bounds.minX + (localX - layout.offsetX) / layout.scale;
    const worldY = layout.bounds.minY + (localY - layout.offsetY) / layout.scale;
    const workspaceRect = refs.workspace.getBoundingClientRect();
    state.view.x = workspaceRect.width / 2 - worldX * state.view.scale;
    state.view.y = workspaceRect.height / 2 - worldY * state.view.scale;
    render();
  }

  function viewportCenterWorld() {
    const rect = refs.workspace.getBoundingClientRect();
    return screenToWorld(rect.width / 2, rect.height / 2);
  }

  function clientToWorld(clientX, clientY) {
    const rect = refs.workspace.getBoundingClientRect();
    return screenToWorld(clientX - rect.left, clientY - rect.top);
  }

  function screenToWorld(x, y) {
    return {
      x: (x - state.view.x) / state.view.scale,
      y: (y - state.view.y) / state.view.scale,
    };
  }

  function worldToScreen(x, y) {
    return {
      x: x * state.view.scale + state.view.x,
      y: y * state.view.scale + state.view.y,
    };
  }

  function getNodeScreenBox(node) {
    const point = worldToScreen(node.x, node.y);
    return {
      x: point.x,
      y: point.y,
      width: node.width * state.view.scale,
      height: node.height * state.view.scale,
    };
  }

  function findNode(nodeId) {
    return state.nodes.find((node) => node.id === nodeId) || null;
  }

  function findEdge(edgeId) {
    return state.edges.find((edge) => edge.id === edgeId) || null;
  }

  function resolveRuntimeFile(nodeId) {
    const entry = state.runtimeFiles.get(nodeId);
    return entry ? entry.file : null;
  }

  function ensureObjectUrl(nodeId, file) {
    const entry = state.runtimeFiles.get(nodeId);
    if (!entry) {
      return "";
    }
    if (!entry.objectUrl) {
      entry.objectUrl = URL.createObjectURL(file);
    }
    return entry.objectUrl;
  }

  function detectPreviewKind(fileLike, ext) {
    const mime = String(fileLike.type || fileLike.mime || "").toLowerCase();
    const extension = String(ext || getFileExtension(fileLike.name || "")).toLowerCase();
    if (mime.startsWith("image/") || ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"].includes(extension)) {
      return "image";
    }
    if (mime === "application/pdf" || extension === "pdf") {
      return "pdf";
    }
    if (mime.startsWith("video/") || ["mp4", "webm", "mov", "m4v", "ogg"].includes(extension)) {
      return "video";
    }
    if (mime.startsWith("audio/") || ["mp3", "wav", "ogg", "m4a", "flac"].includes(extension)) {
      return "audio";
    }
    if (["txt", "md", "json", "js", "ts", "css", "xml", "yaml", "yml", "csv", "log", "py", "java", "c", "cpp", "sql"].includes(extension)) {
      return extension === "csv" ? "spreadsheet" : "text";
    }
    if (extension === "html" || extension === "htm") {
      return "html";
    }
    if (extension === "docx") {
      return "docx";
    }
    if (extension === "pptx" || mime.includes("presentation")) {
      return "slides";
    }
    if (extension === "ppt") {
      return "slides";
    }
    if (["xlsx", "xls", "csv"].includes(extension)) {
      return "spreadsheet";
    }
    return "generic";
  }

  function getPreviewBadge(kind) {
    switch (kind) {
      case "image":
        return "图片预览";
      case "pdf":
        return "PDF 预览";
      case "video":
        return "视频预览";
      case "audio":
        return "音频预览";
      case "text":
        return "文本预览";
      case "docx":
        return "Word 文本提取";
      case "slides":
        return "演示文稿提取";
      case "spreadsheet":
        return "表格预览";
      default:
        return "元信息占位";
    }
  }

  function getFileVisual(fileRef) {
    switch (fileRef.previewKind) {
      case "pdf":
        return { theme: "pdf", glyph: "PDF", label: "文档" };
      case "spreadsheet":
        return { theme: "sheet", glyph: "XLS", label: "表格" };
      case "docx":
        return { theme: "doc", glyph: "DOC", label: "文稿" };
      case "slides":
        return { theme: "slide", glyph: "PPT", label: "演示" };
      case "image":
        return { theme: "image", glyph: "IMG", label: "图片" };
      case "video":
        return { theme: "video", glyph: "VID", label: "视频" };
      case "audio":
        return { theme: "audio", glyph: "AUD", label: "音频" };
      case "text":
        return { theme: "code", glyph: "TXT", label: "文本" };
      default:
        return { theme: "generic", glyph: getGlyphLabel(fileRef.ext), label: "文件" };
    }
  }

  function getGlyphLabel(ext) {
    const normalized = String(ext || "file").replace(/^\./, "").toUpperCase();
    return normalized.slice(0, 4) || "FILE";
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) {
      return "0 B";
    }
    const units = ["B", "KB", "MB", "GB"];
    const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    const value = bytes / 1024 ** index;
    return `${value.toFixed(value >= 100 || index === 0 ? 0 : 1)} ${units[index]}`;
  }

  function formatTime(value) {
    try {
      return new Date(value).toLocaleString("zh-CN", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch (error) {
      return "未知";
    }
  }

  function formatDateForFilename(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
      date.getDate()
    ).padStart(2, "0")}-${String(date.getHours()).padStart(2, "0")}${String(date.getMinutes()).padStart(2, "0")}`;
  }

  function extractTrailingNumber(value) {
    const match = String(value || "").match(/(\d+)(?!.*\d)/);
    return match ? Number(match[1]) : 0;
  }

  function computeAssetIdFromFile(file) {
    return computeAssetIdFromRef({
      name: file?.name || "",
      size: file?.size || 0,
      lastModified: file?.lastModified || 0,
    });
  }

  function computeAssetIdFromRef(fileRef) {
    return [
      String(fileRef?.name || "").toLowerCase(),
      Number(fileRef?.size) || 0,
      Number(fileRef?.lastModified) || 0,
    ].join("__");
  }

  function getFileExtension(filename) {
    const match = String(filename || "").toLowerCase().match(/\.([^.]+)$/);
    return match ? match[1] : "file";
  }

  function normalizeRelativePath(value) {
    return String(value || "").replaceAll("\\", "/").replace(/^\/+/, "");
  }

  function generateId(prefix) {
    return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function mod(value, divisor) {
    return ((value % divisor) + divisor) % divisor;
  }

  function snap(node, value) {
    const step = state.view.scale >= 0.65 ? 8 : 4;
    return Math.round(value / step) * step;
  }

  function decodeUtf8(bytes) {
    return new TextDecoder("utf-8").decode(bytes);
  }

  function escapeHtml(value) {
    return String(value || "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function escapeAttribute(value) {
    return escapeHtml(value).replaceAll("\n", "&#10;");
  }
})();
