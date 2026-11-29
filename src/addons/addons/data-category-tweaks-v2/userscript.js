export default async function ({ addon, console, msg, safeMsg }) {
  const ScratchBlocks = await addon.tab.traps.getBlockly();

  const SMALL_GAP = 8;
  const BIG_GAP = 24;

  const vm = addon.tab.traps.vm;

  // Used in setting change handler. Updated in getBlocksXML.
  // (Yes this is weird but it's how it was originally and I'm too scared to change it)
  let hasSeparateListCategory = false;

  const separateVariablesByType = (toolboxXML) => {
    const listButtonIndex = toolboxXML.findIndex(
      (i) => i.getAttribute("callbackkey") === "CREATE_LIST" || i.getAttribute("type") === "data_addtolist"
    );
    return {
      variables: toolboxXML.slice(0, listButtonIndex),
      lists: toolboxXML.slice(listButtonIndex, toolboxXML.length),
    };
  };

  const separateLocalVariables = (workspace, toolboxXML) => {
    const { variables, lists } = separateVariablesByType(toolboxXML);

    const makeLabel = (l10n) => {
      const label = document.createElement("label");
      label.setAttribute("text", msg(l10n));
      return label;
    };

    const fixGaps = (variables) => {
      if (variables.length > 0) {
        for (var i = 0; i < variables.length - 1; i++) {
          variables[i].setAttribute("gap", SMALL_GAP);
        }
        variables[i].setAttribute("gap", BIG_GAP);
      }
    };

    const separateVariablesByScope = (xml) => {
      const before = [];
      const global = [];
      const local = [];
      const after = [];

      for (const blockXML of xml) {
        if (blockXML.hasAttribute("id")) {
          const id = blockXML.getAttribute("id");
          const variable = workspace.getVariableById(id);
          if (!variable || !variable.isLocal) {
            global.push(blockXML);
          } else {
            local.push(blockXML);
          }
        } else if (global.length || local.length) {
          after.push(blockXML);
        } else {
          before.push(blockXML);
        }
      }

      const result = before;

      if (global.length) {
        result.push(makeLabel("for-all-sprites"));
        fixGaps(global);
        result.push(...global);
      }

      if (local.length) {
        result.push(makeLabel("for-this-sprite-only"));
        fixGaps(local);
        result.push(...local);
      }

      return result.concat(after);
    };

    return separateVariablesByScope(variables).concat(separateVariablesByScope(lists));
  };

  const moveReportersDown = (toolboxXML) => {
    const { variables, lists } = separateVariablesByType(toolboxXML);

    const moveReportersToEnd = (xml) => {
      const reporters = [];
      const everythingElse = [];

      for (const blockXML of xml) {
        if (blockXML.hasAttribute("id") || blockXML.tagName === "BUTTON") {
          // Round reporters and the create variable button
          reporters.push(blockXML);
        } else {
          // Everything else like "change variable by 1"
          everythingElse.push(blockXML);
        }
      }

      if (everythingElse.length) {
        everythingElse[everythingElse.length - 1].setAttribute("gap", BIG_GAP);
      }

      return everythingElse.concat(reporters);
    };

    return moveReportersToEnd(variables).concat(moveReportersToEnd(lists));
  };

  const DataCategory = ScratchBlocks.DataCategory;
  let variableCategory;
  let listCategory;
  const variableCategoryCallback = (workspace) => {
    let result = DataCategory(workspace);

    if (!addon.self.disabled && addon.settings.get("moveReportersDown")) {
      result = moveReportersDown(result);
    }

    if (!addon.self.disabled && addon.settings.get("separateLocalVariables")) {
      result = separateLocalVariables(workspace, result);
    }

    if (addon.self.disabled || !hasSeparateListCategory) {
      return result;
    }

    const { variables, lists } = separateVariablesByType(result);
    variableCategory = variables;
    listCategory = lists;
    return variableCategory;
  };
  const listCategoryCallback = () => {
    // Computed in variable category callback, which should be called before this method.
    return listCategory;
  };

  // Each time a new workspace is made, these callbacks are reset, so re-register whenever a flyout is shown.
  // https://github.com/scratchfoundation/scratch-blocks/blob/61f02e4cac0f963abd93013842fe536ef24a0e98/core/flyout_base.js#L469
  const oldShow = ScratchBlocks.Flyout.prototype.show;
  ScratchBlocks.Flyout.prototype.show = function (xmlList) {
    this.workspace_.registerToolboxCategoryCallback("VARIABLE", variableCategoryCallback);
    this.workspace_.registerToolboxCategoryCallback("LIST", listCategoryCallback);
    return oldShow.call(this, xmlList);
  };

  // Use Scratch's extension category mechanism to replace the data category with our own.
  // https://github.com/scratchfoundation/scratch-gui/blob/ddd2fa06f2afa140a46ec03be91796ded861e65c/src/containers/blocks.jsx#L344
  // https://github.com/scratchfoundation/scratch-gui/blob/2ceab00370ad7bd8ecdf5c490e70fd02152b3e2a/src/lib/make-toolbox-xml.js#L763
  // https://github.com/scratchfoundation/scratch-vm/blob/a0c11d6d8664a4f2d55632e70630d09ec6e9ae28/src/engine/runtime.js#L1381
  // runtime.getBlocksXML 会把这些字段直接交给 xmlEscape；某些扩展（或已经过
  // format-message 翻译、但未解包的 {message, format} 对象）写入的 name/id/颜色
  // 不是字符串，xmlEscape 会打印 "Unexpected input recieved in replaceUnsafeChars"
  // 并把对象原样拼进 XML。这里在调用原实现前统一归一为字符串。
  const XML_STRING_FIELDS = ['name', 'id', 'color1', 'color2', 'menuIconURI', 'blockIconURI'];
  const sanitizedFields = new Set();
  const asXMLString = value => {
    if (typeof value === 'string') return value;
    if (value && typeof value === 'object') {
      for (const key of ['message', 'default', 'text', 'id']) {
        if (typeof value[key] === 'string') return value[key];
      }
    }
    return value === undefined || value === null ? '' : String(value);
  };
  const sanitizeBlockInfo = runtime => {
    const infos = runtime && runtime._blockInfo;
    if (!Array.isArray(infos)) return;
    for (const info of infos) {
      if (!info || typeof info !== 'object') continue;
      for (const field of XML_STRING_FIELDS) {
        if (typeof info[field] === 'string' || !(field in info)) continue;
        const dirty = info[field];
        info[field] = asXMLString(dirty);
        const key = `${info.id}.${field}`;
        if (!sanitizedFields.has(key)) {
          sanitizedFields.add(key);
          console.warn(`data-category-tweaks-v2: normalized non-string ${field} of category`, info.id, dirty);
        }
      }
    }
  };

  const originalGetBlocksXML = vm.runtime.getBlocksXML;
  vm.runtime.getBlocksXML = function (target) {
    sanitizeBlockInfo(this);
    const result = originalGetBlocksXML.call(this, target);
    hasSeparateListCategory = addon.settings.get("separateListCategory");
    if (!addon.self.disabled && hasSeparateListCategory) {
      result.push({
        id: "data",
        xml: `
        <category
          name="%{BKY_CATEGORY_VARIABLES}"
          id="variables"
          colour="${ScratchBlocks.Colours.data.primary}"
          secondaryColour="${ScratchBlocks.Colours.data.tertiary}"
          custom="VARIABLE">
        </category>
        <category
          name="${safeMsg("list-category")}"
          id="lists"
          colour="${ScratchBlocks.Colours.data_lists.primary}"
          secondaryColour="${ScratchBlocks.Colours.data_lists.tertiary}"
          custom="LIST">
        </category>`,
      });
      result.map = (callback) => {
        // Prevent Scratch from trying to change the color of the added category in high contrast mode.
        // https://github.com/scratchfoundation/scratch-gui/blob/44eb578/src/containers/blocks.jsx#L358-L361
        // https://github.com/scratchfoundation/scratch-gui/blob/44eb578/src/lib/themes/blockHelpers.js#L18-L53
        return Array.prototype.map.call(result, (extension) => {
          if (extension.id === "data") return extension;
          else return callback(extension);
        });
      };
    }
    return result;
  };

  // If editingTarget is set, the editor has already rendered and we have to tell it to rerender.
  if (vm.editingTarget) {
    vm.emitWorkspaceUpdate();
  }

  addon.settings.addEventListener("change", (e) => {
    // When the separate list category option changes, we need to do a workspace update.
    // For all other options, just refresh the toolbox.
    // Always doing both of these in response to a settings change causes many issues.
    if (addon.settings.get("separateListCategory") !== hasSeparateListCategory) {
      if (vm.editingTarget) {
        vm.emitWorkspaceUpdate();
      }
    } else {
      const workspace = Blockly.getMainWorkspace();
      if (workspace) {
        workspace.refreshToolboxSelection_();
      }
    }
  });

  const dynamicEnableOrDisable = () => {
    // Enabling/disabling is similar to changing settings.
    // If separate list category is enabled, a workspace update is needed.
    // If any other setting is enabled, refresh the toolbox.
    if (addon.settings.get("separateListCategory")) {
      if (vm.editingTarget) {
        vm.emitWorkspaceUpdate();
      }
    }
    if (addon.settings.get("separateLocalVariables") || addon.settings.get("moveReportersDown")) {
      const workspace = Blockly.getMainWorkspace();
      if (workspace) {
        workspace.refreshToolboxSelection_();
      }
    }
  };

  addon.self.addEventListener("disabled", () => {
    dynamicEnableOrDisable();
  });
  addon.self.addEventListener("reenabled", () => {
    dynamicEnableOrDisable();
  });
}
