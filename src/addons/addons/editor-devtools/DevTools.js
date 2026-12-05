// import ShowBroadcast from "./show-broadcast.js";
import DomHelpers from "./DomHelpers.js";
import UndoGroup from "./UndoGroup.js";

export default class DevTools {
  constructor(addon, msg, m) {
    this.addon = addon;
    this.msg = msg;
    this.m = m;
    /**
     * @type {VirtualMachine}
     */
    this.domHelpers = new DomHelpers(addon);

    this.codeTab = null;
    this.costTab = null;
    this.costTabBody = null;
    this.selVarID = null;
    this.canShare = false;

    this.mouseXY = { x: 0, y: 0 };

    this._diag = {rounds: 0, lastRoundAt: 0, initInnerCalls: 0, lastInitInnerAt: 0, lastError: null};
    if (typeof window !== "undefined") {
      window.hmDevToolsDebug = () => ({
        ...this._diag,
        // A stale reference present in this object but no longer in the document
        // is the signature of the project-page remount bug.
        codeTabAttached: !!(this.codeTab && document.contains(this.codeTab)),
        costTabAttached: !!(this.costTab && document.contains(this.costTab)),
        costTabBodyAttached: !!(this.costTabBody && document.contains(this.costTabBody)),
        listeners: this.domHelpers.events.length,
        mode: addon.tab.editorMode
      });
    }
  }

  async init() {
    // Not awaited on purpose, but caught: a rejected context-menu setup used to
    // become an unhandled rejection and leave the addon half-alive with no trace.
    this.addContextMenus().catch(error => {
      if (window.__hmAddonNoteError) {
        window.__hmAddonNoteError("editor-devtools", "addContextMenus", error);
      }
      console.error("[editor-devtools] context menus failed", error);
    });
    while (true) {
      let root = null;
      this._diag.rounds++;
      this._diag.lastRoundAt = Date.now();
      try {
        root = await this.addon.tab.waitForElement("ul[class*=gui_tab-list_]", {
          markAsSeen: true,
          reduxEvents: [
            "scratch-gui/mode/SET_PLAYER",
            "fontsLoaded/SET_FONTS_LOADED",
            "scratch-gui/locales/SELECT_LOCALE",
          ],
          reduxCondition: (state) => !state.scratchGui.mode.isPlayerOnly,
        });
        const ready = this.initInner(root);
        if (ready === false) {
          throw new Error("tab list is not populated yet");
        }
      } catch (error) {
        // Coming back from the project page remounts the tab list. A round that
        // resolves a half-built list used to throw out of init(), ending the
        // while loop permanently -- devtools stayed dead until a full reload.
        // Release the seen mark so the next round can retry the SAME node
        // (waitForElement hides seen elements forever otherwise), back off, and
        // keep the loop alive.
        if (root && this.addon.tab._seenElements) {
          this.addon.tab._seenElements.delete(root);
        }
        this._diag.lastError = error && error.message ? error.message : String(error);
        if (window.__hmAddonNoteError) {
          window.__hmAddonNoteError("editor-devtools", "init loop", error);
        }
        console.error("[editor-devtools] init round failed, retrying", error);
        await new Promise(resolve => setTimeout(resolve, 80));
      }
    }
  }
  async addContextMenus() {
    const blockly = await this.addon.tab.traps.getBlockly();
    // Keep the resolved instance on the object. The old code only had a local
    // `blockly` here while the rest of the class used a free `Blockly`
    // identifier that was never bound -- a ReferenceError on every path that
    // reads the workspace (getWorkspace, box paste, clean up).
    this.Blockly = blockly;
    const oldCleanUpFunc = blockly.WorkspaceSvg.prototype.cleanUp;
    const self = this;
    blockly.WorkspaceSvg.prototype.cleanUp = function () {
      if (self.addon.settings.get("enableCleanUpPlus")) {
        self.doCleanUp();
      } else {
        oldCleanUpFunc.call(this);
      }
    };

    // blocks.jsx calls ScratchMsgs.setLocale() on every editor mount and on
    // language change. setLocale() rebuilds Blockly.Msg from the locale table
    // (scratch_msgs.js:60: Blockly.Msg = Object.assign({}, Blockly.Msg, locales[locale])),
    // which discards the CLEAN_UP label written below. That is why the menu text
    // falls back to the native "Clean up Blocks" after a project-page round trip
    // even though the setting is still on. Re-apply after every setLocale.
    const originalMsg = blockly.Msg.CLEAN_UP;
    const nativeCleanUp = () => {
      const msgs = blockly.ScratchMsgs;
      const table = msgs.locales && msgs.locales[msgs.currentLocale_];
      return (table && table.CLEAN_UP) || originalMsg;
    };
    const applyCleanUpLabel = () => {
      if (this.addon.settings.get("enableCleanUpPlus")) {
        blockly.Msg.CLEAN_UP = this.m("clean-plus");
      } else {
        blockly.Msg.CLEAN_UP = nativeCleanUp();
      }
    };
    this._applyCleanUpLabel = applyCleanUpLabel;
    applyCleanUpLabel();

    if (!blockly.ScratchMsgs._hmCleanUpPatched) {
      const oldSetLocale = blockly.ScratchMsgs.setLocale;
      const self = this;
      blockly.ScratchMsgs.setLocale = function (...args) {
        const result = oldSetLocale.apply(this, args);
        if (self._applyCleanUpLabel) self._applyCleanUpLabel();
        return result;
      };
      blockly.ScratchMsgs._hmCleanUpPatched = true;
    }

    this.addon.settings.addEventListener("change", () => applyCleanUpLabel());

    this.addon.tab.createBlockContextMenu(
      (items, block) => {
        items.push({
          enabled: blockly.clipboardXml_,
          text: this.m("paste"),
          separator: true,
          _isDevtoolsFirstItem: true,
          callback: () => {
            let ids = this.getTopBlockIDs();

            document.dispatchEvent(
              new KeyboardEvent("keydown", {
                keyCode: 86,
                ctrlKey: true,
                griff: true,
              })
            );

            setTimeout(() => {
              this.beginDragOfNewBlocksNotInIDs(ids);
            }, 10);
          },
        });
        return items;
      },
      { workspace: true }
    );
    this.addon.tab.createBlockContextMenu(
      (items, block) => {
        // Single-block devtools actions are hidden while a box selection is
        // active (scratch-blocks owns that menu). Each group is independently
        // gated by its own setting: "make space" by enableMakeSpace, the
        // copy / cut trio by enableAdvancedCopy (2026-10-18).
        const boxBlocks = this.getBoxSelectedBlocks();
        const boxActive = boxBlocks && boxBlocks.length > 0;

        if (!boxActive && this.addon.settings.get("enableMakeSpace")) {
          items.push({
            enabled: true,
            text: this.m("make-space"),
            _isDevtoolsFirstItem: true,
            callback: () => {
              this.doCleanUp(block);
            },
            separator: true,
          });
        }
        if (!boxActive && this.addon.settings.get("enableAdvancedCopy")) {
          items.push(
            {
              enabled: true,
              text: this.m("copy-all"),
              callback: () => {
                this.eventCopyClick(block);
              },
              separator: true,
            },
            {
              enabled: true,
              text: this.m("copy-block"),
              callback: () => {
                this.eventCopyClick(block, 1);
              },
            },
            {
              enabled: true,
              text: this.m("cut-block"),
              callback: () => {
                this.eventCopyClick(block, 2);
              },
            }
          );
        }
        // const BROADCAST_BLOCKS = ["event_whenbroadcastreceived", "event_broadcast", "event_broadcastandwait"];
        // if (BROADCAST_BLOCKS.includes(block.type)) {
        //   // Show Broadcast
        //   const broadcastId = this.showBroadcastSingleton.getAssociatedBroadcastId(block.id);
        //   if (broadcastId) {
        //     ["Senders", "Receivers"].forEach((showKey, i) => {
        //       items.push({
        //         enabled: true,
        //         text: this.msg(`show-${showKey}`.toLowerCase()),
        //         callback: () => {
        //           this.showBroadcastSingleton[`show${showKey}`](broadcastId);
        //         },
        //         separator: i == 0,
        //       });
        //     });
        //   }
        // }
        return items;
      },
      { blocks: true }
    );
    this.addon.tab.createBlockContextMenu(
      (items, block) => {
        if (block.getCategory() === "data" || block.getCategory() === "data-lists") {
          this.selVarID = block.getVars()[0];
          items.push({
            enabled: true,
            text: this.m("swap", { var: block.getCategory() === "data" ? this.m("variables") : this.m("lists") }),
            callback: async () => {
              let wksp = this.getWorkspace();
              let v = wksp.getVariableById(this.selVarID);
              // The alert card resolves to the typed string or null (native
              // prompt as fallback when no GUI store is registered).
              let varName = await this.addon.tab.showPrompt({
                content: this.msg("replace", { name: v.name }),
              });
              if (varName) {
                this.doReplaceVariable(this.selVarID, varName, v.type);
              }
            },
            separator: true,
          });
        }
        return items;
      },
      { blocks: true, flyout: true }
    );
  }

  /**
   * Re-apply the "Clean up blocks+" label after the addon locale has actually
   * been swapped in. The ScratchMsgs.setLocale hook runs earlier (during the
   * React remount), when api.js has not loaded the new translations yet, so
   * the label it writes lags one language behind. api.js dispatches
   * `reenabled` right after clearing the message cache; that is the earliest
   * point where this.m() returns the new locale.
   */
  applyCleanUpLabel() {
    if (this._applyCleanUpLabel) this._applyCleanUpLabel();
  }

  getWorkspace() {
    // Prefer the EDITOR workspace: getMainWorkspace() can point at the
    // "make a new block" dialog's workspace, and is re-injected on a
    // project-page round trip.
    const getWorkspace = this.addon.tab.traps.getWorkspace;
    if (getWorkspace && getWorkspace()) return getWorkspace();
    return this.Blockly ? this.Blockly.getMainWorkspace() : null;
  }

  /**
   * Returns the currently box-selected blocks, or null when no box selection
   * is active.  Used to adapt single-block context-menu actions to a whole
   * box selection (e.g. "make space").
   * @returns {Array<!Blockly.BlockSvg>|null}
   */
  getBoxSelectedBlocks() {
    const ws = this.getWorkspace();
    if (ws && ws.getBoxSelection) {
      const sel = ws.getBoxSelection();
      if (sel && sel.size) {
        return Array.from(sel);
      }
    }
    return null;
  }

  isCostumeEditor() {
    return this.costTab.className.indexOf("gui_is-selected") >= 0;
  }

  /**
   * A nicely ordered version of the top blocks
   * @returns {[Blockly.Block]}
   */
  getTopBlocks() {
    let result = this.getOrderedTopBlockColumns();
    let columns = result.cols;
    /**
     * @type {[[Blockly.Block]]}
     */
    let topBlocks = [];
    for (const col of columns) {
      topBlocks = topBlocks.concat(col.blocks);
    }
    return topBlocks;
  }

  /**
   * A much nicer way of laying out the blocks into columns
   */
  /**
   * Lay out the top blocks into tidy columns.  When `blockOrRoots` is a single
   * block, leave extra room around its root (the "make space" action).  When it
   * is a Set of root blocks (a box selection), leave extra room around every
   * one of them.  When omitted, just tidy everything up with no special spacing.
   * @param {Blockly.Block|Set<!Blockly.Block>} [blockOrRoots]
   */
  async doCleanUp(blockOrRoots) {
    let workspace = this.getWorkspace();
    // Build the set of root blocks we should leave extra space around.
    let makeSpaceForBlocks = null;
    if (blockOrRoots instanceof Set) {
      makeSpaceForBlocks = blockOrRoots;
    } else if (blockOrRoots) {
      makeSpaceForBlocks = new Set([blockOrRoots.getRootBlock()]);
    }

    let result = this.getOrderedTopBlockColumns(true);
    let columns = result.cols;
    let orphanCount = result.orphans.blocks.length;
    const hasOrphans = orphanCount > 0 && !blockOrRoots;
    // Ask before opening the undo group: the alert card resolves asynchronously,
    // and any edit made while it is open must not land in this undo group.
    // Cancelling only means "keep the orphaned blocks": they become the first
    // column below and the rest of the tidy-up still runs. Do not treat a false
    // result as aborting doCleanUp (that was the native confirm() behaviour too).
    const removeOrphans = hasOrphans
      ? await this.addon.tab.showConfirm({
          content: this.msg("orphaned", { count: orphanCount }),
        })
      : false;

    UndoGroup.startUndoGroup(workspace);
    if (hasOrphans) {
      if (removeOrphans) {
        for (const block of result.orphans.blocks) {
          block.dispose();
        }
      } else {
        columns.unshift(result.orphans);
      }
    }

    let cursorX = 48;

    let maxWidths = result.maxWidths;

    for (const column of columns) {
      let cursorY = 64;
      let maxWidth = 0;

      for (const block of column.blocks) {
        let isMakeSpace = makeSpaceForBlocks && makeSpaceForBlocks.has(block);
        let extraWidth = isMakeSpace ? 380 : 0;
        let extraHeight = isMakeSpace ? 480 : 72;
        let xy = block.getRelativeToSurfaceXY();
        if (cursorX - xy.x !== 0 || cursorY - xy.y !== 0) {
          block.moveBy(cursorX - xy.x, cursorY - xy.y);
        }
        let heightWidth = block.getHeightWidth();
        cursorY += heightWidth.height + extraHeight;

        let maxWidthWithComments = maxWidths[block.id] || 0;
        maxWidth = Math.max(maxWidth, Math.max(heightWidth.width + extraWidth, maxWidthWithComments));
      }

      cursorX += maxWidth + 96;
    }

    let topComments = workspace.getTopComments();
    for (const comment of topComments) {
      if (comment.setVisible) {
        comment.setVisible(false);
        comment.needsAutoPositioning_ = true;
        comment.setVisible(true);
      }
    }

    setTimeout(async () => {
      // Locate unused local variables...
      let workspace = this.getWorkspace();
      let map = workspace.getVariableMap();
      let vars = map.getVariablesOfType("");
      let unusedLocals = [];

      for (const row of vars) {
        if (row.isLocal) {
          let usages = map.getVariableUsesById(row.getId());
          if (!usages || usages.length === 0) {
            unusedLocals.push(row);
          }
        }
      }

      if (unusedLocals.length > 0) {
        const unusedCount = unusedLocals.length;
        let message = this.msg("unused-var", {
          count: unusedCount,
        });
        for (let i = 0; i < unusedLocals.length; i++) {
          let orphan = unusedLocals[i];
          if (i > 0) {
            message += ", ";
          }
          message += orphan.name;
        }
        if (await this.addon.tab.showConfirm({ content: message })) {
          for (const orphan of unusedLocals) {
            workspace.deleteVariableById(orphan.getId());
          }
        }
      }

      // Locate unused local lists...
      let lists = map.getVariablesOfType("list");
      let unusedLists = [];

      for (const row of lists) {
        if (row.isLocal) {
          let usages = map.getVariableUsesById(row.getId());
          if (!usages || usages.length === 0) {
            unusedLists.push(row);
          }
        }
      }
      if (unusedLists.length > 0) {
        const unusedCount = unusedLists.length;
        let message = this.msg("unused-list", {
          count: unusedCount,
        });
        for (let i = 0; i < unusedLists.length; i++) {
          let orphan = unusedLists[i];
          if (i > 0) {
            message += ", ";
          }
          message += orphan.name;
        }
        if (await this.addon.tab.showConfirm({ content: message })) {
          for (const orphan of unusedLists) {
            workspace.deleteVariableById(orphan.getId());
          }
        }
      }

      UndoGroup.endUndoGroup(workspace);
    }, 100);
  }

  /**
   * Badly Orphaned - might want to delete these!
   * @param topBlock
   * @returns {boolean}
   */
  isBlockAnOrphan(topBlock) {
    return !!topBlock.outputConnection;
  }

  /**
   * Split the top blocks into ordered columns
   * @param separateOrphans true to keep all orphans separate
   * @returns {{orphans: {blocks: [Block], x: number, count: number}, cols: [Col]}}
   */
  getOrderedTopBlockColumns(separateOrphans) {
    let w = this.getWorkspace();
    let topBlocks = w.getTopBlocks();
    let maxWidths = {};

    if (separateOrphans) {
      let topComments = w.getTopComments();

      // todo: tie comments to blocks... find widths and width of block stack row...
      for (const comment of topComments) {
        // comment.autoPosition_();
        // Hiding and showing repositions the comment right next to it's block - nice!
        if (comment.setVisible) {
          comment.setVisible(false);
          comment.needsAutoPositioning_ = true;
          comment.setVisible(true);

          // let bb = comment.block_.svgPath_.getBBox();
          let right = comment.getBoundingRectangle().bottomRight.x;

          // Get top block for stack...
          let root = comment.block_.getRootBlock();
          let left = root.getBoundingRectangle().topLeft.x;
          maxWidths[root.id] = Math.max(right - left, maxWidths[root.id] || 0);
        }
      }
    }

    // Default scratch ordering is horrid... Lets try something more clever.

    /**
     * @type {Col[]}
     */
    let cols = [];
    const TOLERANCE = 256;
    let orphans = { x: -999999, count: 0, blocks: [] };

    for (const topBlock of topBlocks) {
      // let r = b.getBoundingRectangle();
      let position = topBlock.getRelativeToSurfaceXY();
      /**
       * @type {Col}
       */
      let bestCol = null;
      let bestError = TOLERANCE;

      if (separateOrphans && this.isBlockAnOrphan(topBlock)) {
        orphans.blocks.push(topBlock);
        continue;
      }

      // Find best columns
      for (const col of cols) {
        let err = Math.abs(position.x - col.x);
        if (err < bestError) {
          bestError = err;
          bestCol = col;
        }
      }

      if (bestCol) {
        // We found a column that we fitted into
        bestCol.x = (bestCol.x * bestCol.count + position.x) / ++bestCol.count; // re-average the columns as more items get added...
        bestCol.blocks.push(topBlock);
      } else {
        // Create a new column
        cols.push(new Col(position.x, 1, [topBlock]));
      }
    }

    // if (orphans.blocks.length > 0) {
    //     cols.push(orphans);
    // }

    // Sort columns, then blocks inside the columns
    cols.sort((a, b) => a.x - b.x);
    for (const col of cols) {
      col.blocks.sort((a, b) => a.getRelativeToSurfaceXY().y - b.getRelativeToSurfaceXY().y);
    }

    return { cols: cols, orphans: orphans, maxWidths: maxWidths };
  }

  /**
   * Find all the uses of a named variable.
   * @param {string} id ID of the variable to find.
   * @return {!Array.<!Blockly.Block>} Array of block usages.
   */
  getVariableUsesById(id) {
    let uses = [];

    let topBlocks = this.getTopBlocks(true); // todo: Confirm this was the right getTopBlocks?
    for (const topBlock of topBlocks) {
      /** @type {!Array<!Blockly.Block>} */
      let kids = topBlock.getDescendants();
      for (const block of kids) {
        /** @type {!Array<!Blockly.VariableModel>} */
        let blockVariables = block.getVarModels();
        if (blockVariables) {
          for (const blockVar of blockVariables) {
            if (blockVar.getId() === id) {
              uses.push(block);
            }
          }
        }
      }
    }

    return uses;
  }

  /**
   * Quick and dirty replace all instances of one variable / list with another variable / list
   * @param varId original variable name
   * @param newVarName new variable name
   * @param type type of variable ("" = variable, anything else is a list?
   */
  doReplaceVariable(varId, newVarName, type) {
    let wksp = this.getWorkspace();
    let v = wksp.getVariable(newVarName, type);
    if (!v) {
      this.addon.tab.showAlert({ content: this.msg("var-not-exist") });
      return;
    }
    let newVId = v.getId();

    UndoGroup.startUndoGroup(wksp);
    let blocks = this.getVariableUsesById(varId);
    for (const block of blocks) {
      try {
        if (type === "") {
          block.getField("VARIABLE").setValue(newVId);
        } else {
          block.getField("LIST").setValue(newVId);
        }
      } catch (e) {
        // ignore
      }
    }
    UndoGroup.endUndoGroup(wksp);
  }

  /*
    function doInjectScripts(codeString) {
      let w = getWorkspace();
      let xml = new XML(); // document.implementation.createDocument(null, "xml");
      let x = xml.xmlDoc.firstChild;

      let tree = math.parse(codeString);
      console.log(tree);

      const binaryOperatorTypes = {
        add: "operator_add",
        subtract: "operator_subtract",
        this.multiply: "operator_multiply",
        divide: "operator_divide",
      };

      const BLOCK_TYPE = {
        number: "math_number",
        text: "text",
      };

      function translateMathToXml(x, tree, shadowType) {
        let xShadowField = null;
        if (shadowType) {
          let xShadow = xml.newXml(x, "shadow", { type: shadowType });
          if (shadowType === BLOCK_TYPE.number) {
            xShadowField = xml.newXml(xShadow, "field", { name: "NUM" });
          } else if (shadowType === BLOCK_TYPE.text) {
            xShadowField = xml.newXml(xShadow, "field", { name: "TEXT" });
          }
        }

        if (!tree || !tree.type) {
          return;
        }

        if (tree.type === "OperatorNode") {
          let operatorType = binaryOperatorTypes[tree.fn];
          if (operatorType) {
            let xOp = newXml(x, "block", { type: operatorType });
            translateMathToXml(xml.newXml(xOp, "value", { name: "NUM1" }), tree.args[0], BLOCK_TYPE.number);
            translateMathToXml(xml.newXml(xOp, "value", { name: "NUM2" }), tree.args[1], BLOCK_TYPE.number);
            return;
          }

          return;
        }

        if (tree.type === "ConstantNode") {
          // number or text in quotes
          if (xShadowField) {
            xml.setAttr(xShadowField, { text: tree.value });
          }
          return;
        }

        if (tree.type === "SymbolNode") {
          // variable
          let xVar = xml.newXml(x, "block", { type: "data_variable" });
          xml.newXml(xVar, "field", { name: "VARIABLE", text: tree.name });
          return;
        }

        if (tree.type === "FunctionNode") {
          // Method Call
          if (tree.fn.name === "join") {
            let xOp = newXml(x, "block", { type: "operator_join" });
            translateMathToXml(xml.newXml(xOp, "value", { name: "STRING1" }), tree.args[0], BLOCK_TYPE.text);
            translateMathToXml(xml.newXml(xOp, "value", { name: "STRING2" }), tree.args[1], BLOCK_TYPE.text);
            return;
          }
        }
      }

      translateMathToXml(x, tree);
      console.log(x);

      let ids = Blockly.Xml.domToWorkspace(x, w);
      console.log(ids);
    }
     */
  /*
    function clickInject(e) {
      let codeString = window.prompt("Griffpatch: Enter an expression (i.e. a+2*3)");
      if (codeString) {
        doInjectScripts(codeString);
      }
      e.preventDefault();
      return false;
    }
    */

  /**
   * Returns a Set of the top blocks in this workspace / sprite
   * @returns {Set<any>} Set of top blocks
   */
  getTopBlockIDs() {
    let wksp = this.getWorkspace();
    let topBlocks = wksp.getTopBlocks();
    let ids = new Set();
    for (const block of topBlocks) {
      ids.add(block.id);
    }
    return ids;
  }

  /**
   * Initiates a drag event for all block stacks except those in the set of ids.
   * But why? - Because we know all the ids of the existing stacks before we paste / duplicate - so we can find the
   * new stack by excluding all the known ones.
   * @param ids Set of previously known ids
   */
  beginDragOfNewBlocksNotInIDs(ids) {
    if (!this.addon.settings.get("enablePasteBlocksAtMouse")) {
      return;
    }
    let wksp = this.getWorkspace();
    let topBlocks = wksp.getTopBlocks();
    for (const block of topBlocks) {
      if (!ids.has(block.id)) {
        // console.log("I found a new block!!! - " + block.id);
        // todo: move the block to the mouse pointer?
        let mouseXYClone = { x: this.mouseXY.x, y: this.mouseXY.y };
        block.setIntersects(true); // fixes offscreen block pasting in TurboWarp
        this.domHelpers.triggerDragAndDrop(block.svgPath_, null, mouseXYClone);
      }
    }
  }

  updateMousePosition(e) {
    this.mouseXY.x = e.clientX;
    this.mouseXY.y = e.clientY;
  }

  eventMouseMove(e) {
    this.updateMousePosition(e);
  }

  eventKeyDown(e) {
    const switchCostume = (up) => {
      // todo: select previous costume
      let selected = this.costTabBody.querySelector("div[class*='sprite-selector-item_is-selected']");
      let node = up ? selected.parentNode.previousSibling : selected.parentNode.nextSibling;
      if (node) {
        let wrapper = node.closest("div[class*=gui_flex-wrapper]");
        node.querySelector("div[class^='sprite-selector-item_sprite-name']").click();
        node.scrollIntoView({
          behavior: "auto",
          block: "center",
          inline: "start",
        });
        wrapper.scrollTop = 0;
      }
    };

    if (document.URL.indexOf("editor") <= 0) {
      return;
    }

    let ctrlKey = e.ctrlKey || e.metaKey;

    if (e.key === "ArrowLeft" && ctrlKey) {
      // Ctrl + Left Arrow Key
      if (document.activeElement.tagName === "INPUT") {
        return;
      }

      if (this.isCostumeEditor()) {
        switchCostume(true);
        e.cancelBubble = true;
        e.preventDefault();
        return true;
      }
    }

    if (e.key === "ArrowRight" && ctrlKey) {
      // Ctrl + Right Arrow Key
      if (document.activeElement.tagName === "INPUT") {
        return;
      }

      if (this.isCostumeEditor()) {
        switchCostume(false);
        e.cancelBubble = true;
        e.preventDefault();
        return true;
      }
    }

    if (e.keyCode === 86 && ctrlKey && !e.griff) {
      // Ctrl + V
      if (this.Blockly && this.Blockly.boxClipboard_ && this.Blockly.boxClipboard_.length) {
        // A box-selection copy (owned by scratch-blocks) is pending: let Blockly
        // handle the paste so every selected block follows the cursor as one
        // group. Checking boxClipboard_ here (rather than boxActive on Ctrl+C)
        // is order-independent because the buffer is set by the earlier Ctrl+C
        // event and read by this one.
        // Clear the buffer afterwards so it cannot hijack a later normal paste:
        // scratch-blocks never clears boxClipboard_ itself, so a stale buffer
        // would otherwise make the next Ctrl+V paste the old box content. The
        // box paste has already spawned its duplicates by now, so clearing is safe.
        setTimeout(() => { if (this.Blockly) this.Blockly.boxClipboard_ = null; }, 0);
      } else if (this.addon.settings.get("enablePasteBlocksAtMouse")) {
        // Normal paste: hijack it and drag the freshly pasted blocks to the mouse.
        // (A box paste already follows the cursor, so it must not be hijacked.)
        // Set a timeout so we can take control of the paste after the event.
        let ids = this.getTopBlockIDs();
        setTimeout(() => {
          this.beginDragOfNewBlocksNotInIDs(ids);
        }, 10);
      }
    }

    // if (e.keyCode === 220 && (!document.activeElement || document.activeElement.tagName === 'INPUT')) {
    //
    // }
  }

  eventCopyClick(block, blockOnly) {
    let wksp = this.getWorkspace();

    if (block) {
      block.select();
      let next = blockOnly ? block.getNextBlock() : null;
      if (next) {
        next.unplug(false); // setParent(null);
      }

      // separate child temporarily
      document.dispatchEvent(new KeyboardEvent("keydown", { keyCode: 67, ctrlKey: true }));
      if (next || blockOnly === 2) {
        setTimeout(() => {
          if (next) {
            wksp.undo(); // undo the unplug above...
          }
          if (blockOnly === 2) {
            UndoGroup.startUndoGroup(wksp);
            block.dispose(true);
            UndoGroup.endUndoGroup(wksp);
          }
        }, 0);
      }
    }
  }

  eventMouseDown(e) {
    this.updateMousePosition(e);
  }

  eventMouseUp(e) {
    this.updateMousePosition(e);
  }

  initInner(root) {
    this._diag.initInnerCalls++;
    this._diag.lastInitInnerAt = Date.now();
    const guiTabs = root && root.childNodes;
    const codeTab = guiTabs && guiTabs[0];
    const costTab = guiTabs && guiTabs[1];
    // Coming back from the project page resolves the tab list while React is
    // still filling it. guiTabs[1] can be missing or a text node; reading .id
    // off it used to throw and permanently end the caller's while loop.
    if (!codeTab || !costTab || !costTab.id) {
      return false;
    }

    if (this.codeTab && this.codeTab !== codeTab) {
      // We have been CHANGED!!! - Happens when going to project page, and then back inside again!!!
      this.domHelpers.unbindAllEvents();
    }

    this.codeTab = codeTab;
    this.costTab = costTab;
    this.costTabBody = document.querySelector('div[aria-labelledby="' + this.costTab.id + '"]');

    this.domHelpers.bindOnce(document, "keydown", (...e) => this.eventKeyDown(...e), true);
    this.domHelpers.bindOnce(document, "mousemove", (...e) => this.eventMouseMove(...e), true);
    this.domHelpers.bindOnce(document, "mousedown", (...e) => this.eventMouseDown(...e), true); // true to capture all mouse downs 'before' the dom events handle them
    this.domHelpers.bindOnce(document, "mouseup", (...e) => this.eventMouseUp(...e), true);
    return true;
  }
}

class Col {
  /**
   * @param x {Number} x position (for ordering)
   * @param count {Number}
   * @param blocks {[Block]}
   */
  constructor(x, count, blocks) {
    /**
     * x position (for ordering)
     * @type {Number}
     */
    this.x = x;
    /**
     * @type {Number}
     */
    this.count = count;
    /**
     * @type {[Blockly.Block]}
     */
    this.blocks = blocks;
  }
}
