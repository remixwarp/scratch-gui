import WindowManager from '../../window-system/window-manager.js';

export default async function ({ addon, console, msg }) {
  const vm = addon.tab.traps.vm;
  
  let complexityWindow = null;

  const getProjectComplexity = () => {
    let blockCount = 0;
    let scriptCount = 0;
    let maxDepth = 0;
    let totalDepth = 0;
    let blockTypeCount = {};
    let customBlockCount = 0;
    let conditionalBlockCount = 0;
    let loopBlockCount = 0;
    let eventBlockCount = 0;
    let longestScript = 0;
    let costumeCount = 0;
    let soundCount = 0;
    
    let sprites = new Set(vm.runtime.targets.map((i) => i.sprite.blocks._blocks));
    
    sprites.forEach((sprite, i) => {
      const blocks = Object.values(sprite).filter((o) => !o.shadow); // shadow blocks should be filtered out
      blockCount += blocks.length;
      
      // Count script stacks
      const scriptBlocks = blocks.filter((o) => !o.parent);
      scriptCount += scriptBlocks.length;
      
      // Analyze each script for complexity metrics
      scriptBlocks.forEach(scriptBlock => {
        const { depth, length } = analyzeScript(sprite, scriptBlock.id);
        maxDepth = Math.max(maxDepth, depth);
        totalDepth += depth;
        longestScript = Math.max(longestScript, length);
      });
      
      // Count block types
      blocks.forEach(block => {
        const opcode = block.opcode;
        blockTypeCount[opcode] = (blockTypeCount[opcode] || 0) + 1;
        
        // Categorize special block types
        if (opcode.includes('procedures_call')) {
          customBlockCount++;
        } else if (opcode.includes('control_if') || opcode.includes('control_if_else')) {
          conditionalBlockCount++;
        } else if (opcode.includes('control_repeat') || opcode.includes('control_forever') || opcode.includes('control_while')) {
          loopBlockCount++;
        } else if (opcode.includes('event_when')) {
          eventBlockCount++;
        }
      });
    });
    
    // Count costumes and sounds from all targets
    vm.runtime.targets.forEach(target => {
      if (target.sprite) {
        costumeCount += target.sprite.costumes.length;
        soundCount += target.sprite.sounds.length;
      }
    });
    
    const averageDepth = scriptCount > 0 ? totalDepth / scriptCount : 0;
    const complexityScore = calculateComplexityScore({
      blockCount,
      scriptCount,
      maxDepth,
      averageDepth,
      customBlockCount,
      conditionalBlockCount,
      loopBlockCount,
      longestScript
    });

    return {
      blockCount,
      scriptCount,
      spriteCount: sprites.size - 1, // Backdrop counts as a target so we can subtract it
      maxDepth,
      averageDepth: Math.round(averageDepth * 10) / 10,
      longestScript,
      customBlockCount,
      conditionalBlockCount,
      loopBlockCount,
      eventBlockCount,
      costumeCount,
      soundCount,
      complexityScore,
      blockTypeCount
    };
  };

  const analyzeScript = (sprite, blockId, depth = 0) => {
    const block = sprite[blockId];
    if (!block) return { depth: 0, length: 0 };
    
    let maxDepth = depth;
    let length = 1;
    
    // Check nested blocks (like inside if/else, loops)
    if (block.inputs) {
      Object.values(block.inputs).forEach(input => {
        if (input.block) {
          const nested = analyzeScript(sprite, input.block, depth + 1);
          maxDepth = Math.max(maxDepth, nested.depth);
          length += nested.length;
        }
      });
    }
    
    // Check next block in sequence
    if (block.next) {
      const next = analyzeScript(sprite, block.next, depth);
      maxDepth = Math.max(maxDepth, next.depth);
      length += next.length;
    }
    
    return { depth: maxDepth, length };
  };

  const calculateComplexityScore = (metrics) => {
    // Enhanced complexity scoring algorithm
    let score = 0;
    
    // Base complexity from block count (weight: low)
    score += metrics.blockCount * 0.1;
    
    // Script count (weight: medium) - more scripts = more complexity
    score += metrics.scriptCount * 2;
    
    // Nesting depth (weight: high) - deep nesting is harder to understand
    score += metrics.maxDepth * 8;
    score += metrics.averageDepth * 4;
    
    // Custom blocks (weight: medium) - can reduce or increase complexity
    score += metrics.customBlockCount * 3;
    
    // Control flow complexity (weight: high)
    score += metrics.conditionalBlockCount * 4; // if/else statements
    score += metrics.loopBlockCount * 5; // loops are complex
    
    // Script length penalty - very long scripts are hard to maintain
    const longScriptPenalty = Math.max(0, metrics.longestScript - 15) * 1.2;
    score += longScriptPenalty;
    
    // Bonus for good practices
    if (metrics.customBlockCount > 0 && metrics.blockCount > 50) {
      score -= 10; // Bonus for using custom blocks in larger projects
    }
    
    return Math.max(0, Math.round(score));
  };



  const showComplexityDetails = async () => {
    // 如果窗口已存在，显示并聚焦
    if (complexityWindow) {
      complexityWindow.show().bringToFront();
      return;
    }

    let metrics = getProjectComplexity();
    
    // 创建自由窗口
    complexityWindow = WindowManager.createWindow({
      id: 'block-count-complexity',
      title: msg('complexity-title', '项目复杂度分析'),
      width: 760,
      height: 600,
      minWidth: 600,
      minHeight: 450,
      className: 'sa-block-count-window',
      onClose: () => {
        if (languageChangeListener) {
          addon.tab.redux.removeEventListener('statechanged', languageChangeListener);
        }
        complexityWindow = null;
      }
    });
    
    let languageChangeListener;
    let currentMode = 'original';
    
    // 加载Chart.js库
    async function loadChartJS() {
      return new Promise((resolve, reject) => {
        if (window.Chart) {
          console.log('Chart.js 已存在');
          resolve();
          return;
        }
        
        console.log('开始加载 Chart.js...');
        const script = document.createElement('script');
        script.src = 'https://unpkg.com/chart.js@4.4.0/dist/chart.umd.js';
        script.onload = () => {
          console.log('Chart.js 加载完成');
          resolve();
        };
        script.onerror = (e) => {
          console.error('Chart.js 加载失败:', e);
          reject(e);
        };
        document.head.appendChild(script);
      });
    }
    
    // 加载Chart.js
    await loadChartJS();
    
    // 图表实例
    let chartInstance = null;
    let mathLogicChartInstance = null;
    let drScratchChartInstance = null;
    
    // 检查是否为标准积木
    const isStandardBlock = (opcode) => {
      const standardCategories = [
        'motion_', 'looks_', 'sound_', 'event_', 'control_', 
        'sensing_', 'operator_', 'data_', 'video_',
        'procedures_', 'argument_'
      ];
      
      return standardCategories.some(category => opcode.startsWith(category));
    };
    
    // 从积木操作码提取扩展ID
    const getExtensionIdFromOpcode = (opcode) => {
      const underscoreIndex = opcode.indexOf('_');
      if (underscoreIndex > 0) {
        return opcode.substring(0, underscoreIndex);
      }
      return opcode;
    };
    
    // 从扩展ID获取扩展名称
    const getExtensionNameFromId = (extensionId) => {
      const defaultExtensionNames = {
        'music': 'Music',
        'pen': 'Pen',
        'videoSensing': 'Video Sensing',
        'text2speech': 'Text to Speech',
        'translate': 'Translate',
        'makeymakey': 'Makey Makey',
        'microbit': 'micro:bit',
        'ev3': 'LEGO EV3',
        'wedo2': 'LEGO WeDo 2.0',
        'boost': 'LEGO BOOST'
      };
      
      return defaultExtensionNames[extensionId] || extensionId;
    };
    
    // 获取扩展积木
    const getExtensionBlocks = (projectData) => {
      const extensionBlocks = [];
      const targets = projectData.targets || [];
      
      targets.forEach(target => {
        const blocks = target.blocks || {};
        Object.values(blocks).forEach(block => {
          if (block.opcode && !isStandardBlock(block.opcode)) {
            const extensionId = getExtensionIdFromOpcode(block.opcode);
            extensionBlocks.push({
              opcode: block.opcode,
              extensionId: extensionId
            });
          }
        });
      });
      
      return extensionBlocks;
    };
    
    // 获取积木类型
    const getBlockCategory = (opcode, extensionNameMap = {}) => {
      if (opcode.startsWith('motion_')) return msg('category-motion', '运动');
      if (opcode.startsWith('looks_')) return msg('category-looks', '外观');
      if (opcode.startsWith('sound_')) return msg('category-sound', '声音');
      if (opcode.startsWith('event_')) return msg('category-events', '事件');
      if (opcode.startsWith('control_')) return msg('category-control', '控制');
      if (opcode.startsWith('sensing_')) return msg('category-sensing', '侦测');
      if (opcode.startsWith('operator_')) return msg('category-operators', '运算');
      if (opcode.startsWith('data_')) return msg('category-data', '数据');
      if (opcode.startsWith('video_')) return msg('category-video', '视频');
      
      // 自定义函数和参数
      if (opcode.startsWith('procedures_')) return msg('category-procedures', '自定义函数');
      if (opcode.startsWith('argument_')) return msg('category-procedures', '自定义函数');
      
      // 扩展积木处理
      if (!isStandardBlock(opcode)) {
        const extensionId = getExtensionIdFromOpcode(opcode);
        if (extensionNameMap[extensionId]) {
          return extensionNameMap[extensionId];
        }
        return getExtensionNameFromId(extensionId);
      }
      
      return msg('category-other', '其他');
    };
    
    // 分析扩展
    const analyzeExtensions = (analysis, projectData) => {
      const extensions = projectData.extensions || [];
      const extensionURLs = projectData.extensionURLs || {};
      
      // 获取所有扩展积木操作码
      const extensionBlocks = getExtensionBlocks(projectData);
      
      // 分析扩展信息
      extensions.forEach(ext => {
        let extensionName = getExtensionNameFromId(ext);
        
        const extensionInfo = {
          id: ext,
          name: extensionName,
          color: null,
          url: extensionURLs[ext] || null,
          blocks: extensionBlocks.filter(block => block.extensionId === ext)
        };
        
        analysis.extensions.push(extensionInfo);
      });
      
      // 检查画笔扩展使用情况
      const penBlocks = extensionBlocks.filter(block => block.extensionId === 'pen');
      if (penBlocks.length > 0 && !extensions.includes('pen')) {
        const penExtensionInfo = {
          id: 'pen',
          name: '画笔',
          color: null,
          url: null,
          blocks: penBlocks
        };
        analysis.extensions.push(penExtensionInfo);
      }
    };
    
    // 分析代码块
    const analyzeBlocks = (analysis, projectData, extensionNameMap = {}) => {
      const targets = projectData.targets || [];
      
      targets.forEach(target => {
        const blocks = target.blocks || {};
        
        Object.values(blocks).forEach(block => {
          if (block.opcode) {
            analysis.totalBlocks++;
            
            const category = getBlockCategory(block.opcode, extensionNameMap);
            analysis.codeTypes[category] = (analysis.codeTypes[category] || 0) + 1;
          }
        });
      });
    };
    
    // 分析精灵和舞台
    const analyzeSprites = (analysis, projectData) => {
      const targets = projectData.targets || [];
      const sprites = targets.filter(t => !t.isStage);
      
      analysis.sprites = sprites.length;
      
      // 统计造型和声音
      targets.forEach(target => {
        if (target.costumes) {
          analysis.costumeCount += target.costumes.length;
        }
        if (target.sounds) {
          analysis.soundCount += target.sounds.length;
        }
        if (target.variables) {
          analysis.variableCount += Object.keys(target.variables).length;
        }
        if (target.lists) {
          analysis.listCount += Object.keys(target.lists).length;
        }
      });
    };
    
    // 分析有效积木和函数定义
    const analyzeEffectiveBlocks = (analysis, projectData) => {
      const targets = projectData.targets || [];
      
      targets.forEach(target => {
        const blocks = target.blocks || {};
        Object.values(blocks).forEach(block => {
          if (block.opcode) {
            // 统计有效积木（非 shadow）
            if (!block.shadow) {
              analysis.effectiveBlocks++;
            }
            
            // 统计函数定义
            if (block.opcode === 'procedures_definition') {
              analysis.functionDefinitions++;
            }
          }
        });
      });
    };
    
    // 执行分析
    const performAnalysis = (projectData) => {
      const analysis = {
        totalBlocks: 0,
        codeTypes: {},
        extensions: [],
        sprites: 0,
        effectiveBlocks: 0,
        functionDefinitions: 0,
        costumeCount: 0,
        soundCount: 0,
        variableCount: 0,
        listCount: 0
      };

      // 分析扩展
      analyzeExtensions(analysis, projectData);
      
      // 创建扩展名称映射
      const extensionNameMap = {};
      analysis.extensions.forEach(ext => {
        extensionNameMap[ext.id] = ext.name;
      });
      
      // 分析代码块
      analyzeBlocks(analysis, projectData, extensionNameMap);
      
      // 分析精灵和舞台
      analyzeSprites(analysis, projectData);
      
      // 分析有效积木和函数定义
      analyzeEffectiveBlocks(analysis, projectData);
      
      return analysis;
    };
    
    // 分析项目
    const analyzeProject = async () => {
      try {
        console.log('vm.toJSON 方法:', typeof vm.toJSON);
        
        const projectData = vm.toJSON();
        console.log('项目数据类型:', typeof projectData);
        console.log('项目数据预览:', projectData.substring(0, 200) + '...');
        
        const analysis = performAnalysis(JSON.parse(projectData));
        console.log('分析结果:', analysis);
        return analysis;
      } catch (error) {
        console.error('分析项目时出错:', error);
        // 显示错误信息
        const loadingElement = document.getElementById('saAnalyzeLoading');
        if (loadingElement) {
          loadingElement.innerHTML = `
            <div style="display: flex; flex-direction: column; align-items: center; padding: 40px;">
              <p style="color: #d32f2f;">分析项目时出错: ${error.message}</p>
            </div>
          `;
        }
        return null;
      }
    };
    
    // 计算Dr.Scratch评分
    const calculateDrScratchScores = (projectData) => {
      // 关键修复：初始化键必须与下方赋值键保持「同一来源」（都用 msg() 计算），
      // 否则在英文状态下 init 的中文键不会被 msg 英文键覆盖，导致标签出现
      // 「7 个中文 0 值 + 7 个英文实际分」共 14 项的双重标签 bug。
      const scores = {
        [msg('drscratch-abstraction', '抽象和问题分解')]: 0,
        [msg('drscratch-parallelism', '并行性')]: 0,
        [msg('drscratch-logic', '逻辑思维')]: 0,
        [msg('drscratch-synchronization', '同步')]: 0,
        [msg('drscratch-flow-control', '流程控制')]: 0,
        [msg('drscratch-interactivity', '用户交互')]: 0,
        [msg('drscratch-data-representation', '数据表示')]: 0
      };

      const targets = projectData.targets || [];
      const blockTypes = new Set();
      const eventBlockTypes = new Set();
      const controlBlockTypes = new Set();
      const operatorBlockTypes = new Set();
      const dataBlockTypes = new Set();
      const sensingBlockTypes = new Set();
      const procedureBlockTypes = new Set();
      const variableNames = new Set();
      const listNames = new Set();

      // 收集所有积木块种类
      targets.forEach(target => {
        const blocks = target.blocks || {};
        Object.values(blocks).forEach(block => {
          if (block.opcode) {
            blockTypes.add(block.opcode);
            
            if (block.opcode.startsWith('event_')) {
              eventBlockTypes.add(block.opcode);
            }
            if (block.opcode.startsWith('control_')) {
              controlBlockTypes.add(block.opcode);
            }
            if (block.opcode.startsWith('operator_')) {
              operatorBlockTypes.add(block.opcode);
            }
            if (block.opcode.startsWith('data_')) {
              dataBlockTypes.add(block.opcode);
            }
            if (block.opcode.startsWith('sensing_')) {
              sensingBlockTypes.add(block.opcode);
            }
            if (block.opcode.startsWith('procedures_')) {
              procedureBlockTypes.add(block.opcode);
            }
          }
        });

        // 收集变量和列表名称
        if (target.variables) {
          Object.values(target.variables).forEach(variable => {
            if (Array.isArray(variable) && variable.length > 0) {
              variableNames.add(variable[0]);
            }
          });
        }
        if (target.lists) {
          Object.values(target.lists).forEach(list => {
            if (Array.isArray(list) && list.length > 0) {
              listNames.add(list[0]);
            }
          });
        }
      });

      // 1. 抽象和问题分解
      const spriteCount = targets.filter(t => !t.isStage).length;
      const hasMultipleSprites = spriteCount > 1;
      const hasMultipleScripts = eventBlockTypes.size > 1;
      const hasCustomBlocks = procedureBlockTypes.has('procedures_definition');
      const hasClones = controlBlockTypes.has('control_create_clone_of') || controlBlockTypes.has('control_start_as_clone');
      
      if (hasMultipleSprites && hasMultipleScripts) {
        scores[msg('drscratch-abstraction', '抽象和问题分解')] = 1;
      }
      if (hasCustomBlocks) {
        scores[msg('drscratch-abstraction', '抽象和问题分解')] = 2;
      }
      if (hasClones) {
        scores[msg('drscratch-abstraction', '抽象和问题分解')] = 3;
      }

      // 2. 并行性
      const hasGreenFlag = eventBlockTypes.has('event_whenflagclicked');
      const hasKeyEvents = eventBlockTypes.has('event_whenkeypressed');
      const hasClickEvents = eventBlockTypes.has('event_whenthisspriteclicked');
      const hasMessageEvents = eventBlockTypes.has('event_whenbroadcastreceived');
      const hasCloneEvents = controlBlockTypes.has('control_create_clone_of');
      const hasSensorEvents = eventBlockTypes.has('event_whengreaterthan');
      const hasBackdropEvents = eventBlockTypes.has('event_whenbackdropswitchesto');
      
      if (hasGreenFlag && eventBlockTypes.size > 1) {
        scores[msg('drscratch-parallelism', '并行性')] = 1;
      }
      if ((hasKeyEvents || hasClickEvents) && (eventBlockTypes.size > 2)) {
        scores[msg('drscratch-parallelism', '并行性')] = 2;
      }
      if (hasMessageEvents || hasCloneEvents || hasSensorEvents || hasBackdropEvents) {
        scores[msg('drscratch-parallelism', '并行性')] = 3;
      }

      // 3. 逻辑思维
      const hasIf = controlBlockTypes.has('control_if');
      const hasIfElse = controlBlockTypes.has('control_if_else');
      const hasLogicOps = operatorBlockTypes.has('operator_and') || 
                         operatorBlockTypes.has('operator_or') || 
                         operatorBlockTypes.has('operator_not');
      
      if (hasIf) {
        scores[msg('drscratch-logic', '逻辑思维')] = 1;
      }
      if (hasIfElse) {
        scores[msg('drscratch-logic', '逻辑思维')] = 2;
      }
      if (hasLogicOps) {
        scores[msg('drscratch-logic', '逻辑思维')] = 3;
      }

      // 4. 同步
      const hasWait = controlBlockTypes.has('control_wait');
      const hasBroadcast = eventBlockTypes.has('event_broadcast');
      const hasReceiveMessage = eventBlockTypes.has('event_whenbroadcastreceived');
      const hasStopAll = controlBlockTypes.has('control_stop_all');
      const hasStopThis = controlBlockTypes.has('control_stop_this_script');
      const hasStopOther = controlBlockTypes.has('control_stop_other_scripts_in_sprite');
      const hasWaitUntil = controlBlockTypes.has('control_wait_until');
      const hasBackdropChange = blockTypes.has('looks_nextbackdrop') || blockTypes.has('looks_switchbackdropto');
      const hasBroadcastAndWait = eventBlockTypes.has('event_broadcastandwait');
      
      if (hasWait) {
        scores[msg('drscratch-synchronization', '同步')] = 1;
      }
      if (hasBroadcast || hasReceiveMessage || hasStopAll || hasStopThis || hasStopOther) {
        scores[msg('drscratch-synchronization', '同步')] = 2;
      }
      if (hasWaitUntil || hasBackdropChange || hasBroadcastAndWait) {
        scores[msg('drscratch-synchronization', '同步')] = 3;
      }

      // 5. 流程控制
      const hasSequence = blockTypes.size > 0;
      const hasRepeat = controlBlockTypes.has('control_repeat') || controlBlockTypes.has('control_forever');
      const hasRepeatUntil = controlBlockTypes.has('control_repeat_until');
      
      if (hasSequence) {
        scores[msg('drscratch-flow-control', '流程控制')] = 1;
      }
      if (hasRepeat) {
        scores[msg('drscratch-flow-control', '流程控制')] = 2;
      }
      if (hasRepeatUntil) {
        scores[msg('drscratch-flow-control', '流程控制')] = 3;
      }

      // 6. 用户交互
      const hasGreenFlagEvent = eventBlockTypes.has('event_whenflagclicked');
      const hasKeyPressedEvent = eventBlockTypes.has('event_whenkeypressed');
      const hasSpriteClickedEvent = eventBlockTypes.has('event_whenthisspriteclicked');
      const hasAskWait = sensingBlockTypes.has('sensing_askandwait');
      const hasMouseBlocks = sensingBlockTypes.has('sensing_mousedown') || 
                            sensingBlockTypes.has('sensing_mousex') || 
                            sensingBlockTypes.has('sensing_mousey');
      const hasSensorGreater = eventBlockTypes.has('event_whengreaterthan');
      const hasVideo = Array.from(blockTypes).some(type => type.startsWith('video_'));
      const hasAudioInteraction = blockTypes.has('sound_playuntildone') || 
                                 blockTypes.has('sound_setvolumeto') ||
                                 blockTypes.has('sound_changevolumeby');
      
      if (hasGreenFlagEvent) {
        scores[msg('drscratch-interactivity', '用户交互')] = 1;
      }
      if (hasKeyPressedEvent || hasSpriteClickedEvent || hasAskWait || hasMouseBlocks) {
        scores[msg('drscratch-interactivity', '用户交互')] = 2;
      }
      if (hasSensorGreater || hasVideo || hasAudioInteraction) {
        scores[msg('drscratch-interactivity', '用户交互')] = 3;
      }

      // 7. 数据表示
      const hasSpriteModifiers = blockTypes.size > 0;
      const hasVariableOperations = variableNames.size > 0 && dataBlockTypes.size > 0;
      const hasListOperations = listNames.size > 0 && Array.from(dataBlockTypes).some(type => type.includes('list'));
      
      if (hasSpriteModifiers) {
        scores[msg('drscratch-data-representation', '数据表示')] = 1;
      }
      if (hasVariableOperations) {
        scores[msg('drscratch-data-representation', '数据表示')] = 2;
      }
      if (hasListOperations) {
        scores[msg('drscratch-data-representation', '数据表示')] = 3;
      }

      return scores;
    };
    
    // 计算数学逻辑评分
    const calculateMathLogicScores = (projectData) => {
      const targets = projectData.targets || [];
      
      // 统计各类积木块数量
      let operatorCount = 0;
      let controlCount = 0;
      let dataCount = 0;

      targets.forEach(target => {
        const blocks = target.blocks || {};
        Object.values(blocks).forEach(block => {
          if (!block.opcode) return;
          
          if (block.opcode.startsWith('operator_')) {
            operatorCount++;
          }
          
          if (block.opcode.startsWith('control_')) {
            controlCount++;
          }
          
          if (block.opcode.startsWith('data_')) {
            dataCount++;
          }
        });
      });

      const scores = {
        [msg('mathlogic-operator-complexity', '运算复杂度')]: operatorCount,
        [msg('mathlogic-logic-depth', '逻辑深度')]: controlCount,
        [msg('mathlogic-data-volume', '数据量')]: dataCount
      };

      return scores;
    };
    
    // 显示代码类型分布图
    const displayCodeTypeChart = (analysis) => {
      const canvas = document.getElementById('saCodeTypeChart');
      if (!canvas) return;
      
      const ctx = canvas.getContext('2d');
      try { window.Chart.defaults.color = (window.__saIsDark ? '#e6e6e6' : '#333'); } catch (e) {}
      
      // 定义标准类别的固定顺序
      const standardOrder = [
        msg('category-motion', '运动'), msg('category-looks', '外观'), msg('category-sound', '声音'), msg('category-events', '事件'), msg('category-control', '控制'), msg('category-sensing', '侦测'), msg('category-operators', '运算'), msg('category-data', '数据'), msg('category-procedures', '自定义函数')
      ];
      
      // 分离标准和扩展类别
      const standardCategories = {};
      const extensionCategories = {};
      
      Object.keys(analysis.codeTypes).forEach(category => {
        if (standardOrder.includes(category)) {
          standardCategories[category] = analysis.codeTypes[category];
        } else {
          extensionCategories[category] = analysis.codeTypes[category];
        }
      });
      
      // 按固定顺序排列标准类别
      const orderedStandard = {};
      standardOrder.forEach(category => {
        if (standardCategories[category]) {
          orderedStandard[category] = standardCategories[category];
        }
      });
      
      // 按字母顺序排序扩展类别
      const sortedExtensions = {};
      Object.keys(extensionCategories).sort().forEach(category => {
        sortedExtensions[category] = extensionCategories[category];
      });
      
      // 合并排序后的数据
      const sortedCodeTypes = { ...orderedStandard, ...sortedExtensions };
      const sortedLabels = Object.keys(sortedCodeTypes);
      const sortedData = Object.values(sortedCodeTypes);
      
      // 定义每个类别的颜色
      const categoryColors = {
        [msg('category-motion', '运动')]: '#4C97FF',
        [msg('category-looks', '外观')]: '#9966FF',
        [msg('category-sound', '声音')]: '#CF63CF',
        [msg('category-events', '事件')]: '#FFBF00',
        [msg('category-control', '控制')]: '#FFAB19',
        [msg('category-sensing', '侦测')]: '#5CB1D6',
        [msg('category-operators', '运算')]: '#59C059',
        [msg('category-data', '数据')]: '#FF8C1A',
        [msg('category-procedures', '自定义函数')]: '#FF6680'
      };
      
      // 为扩展生成默认颜色
      const extensionColors = [
        '#3498DB', '#E74C3C', '#F39C12', '#27AE60', '#16A085', 
        '#2ECC71', '#E67E22', '#95A5A6', '#34495E', '#7F8C8D', 
        '#9B59B6', '#1ABC9C', '#2C3E50', '#F1C40F', '#D35400', 
        '#C0392B', '#BDC3C7', '#7F8C8D', '#95A5A6'
      ];
      
      // 为每个标签分配对应颜色
      const assignedColors = sortedLabels.map((label, index) => {
        if (categoryColors[label]) {
          return categoryColors[label];
        } else {
          return extensionColors[index % extensionColors.length];
        }
      });
      
      // 销毁现有图表
      if (chartInstance) {
        chartInstance.destroy();
        chartInstance = null;
      }
      
      // 创建新图表
      chartInstance = new Chart(ctx, {
        type: 'doughnut',
        data: {
          labels: sortedLabels,
          datasets: [{
            data: sortedData,
            backgroundColor: assignedColors,
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: {
              position: 'right',
              labels: {
                boxWidth: 12,
                padding: 10,
                font: {
                  size: 11
                }
              }
            },
            tooltip: {
              callbacks: {
                label: function(context) {
                  const label = context.label || '';
                  const value = context.raw || 0;
                  const total = context.dataset.data.reduce((a, b) => a + b, 0);
                  const percentage = ((value / total) * 100).toFixed(1);
                  return `${label}: ${value} (${percentage}%)`;
                }
              }
            }
          }
        }
      });
    };
    
    // 显示Dr.Scratch评分
    const displayDrScratchScores = (scores) => {
      const canvas = document.getElementById('saDrScratchChart');
      if (!canvas) return;
      
      const ctx = canvas.getContext('2d');
      try { window.Chart.defaults.color = (window.__saIsDark ? '#e6e6e6' : '#333'); } catch (e) {}
      
      const labels = Object.keys(scores);
      const data = Object.values(scores);
      const totalScore = data.reduce((sum, val) => sum + val, 0);
      
      // 更新总分
      document.getElementById('saDrScratchTotalScore').textContent = totalScore;
      
      // 计算等级
      let level = msg('astra-level-primary', '初级');
      if (totalScore >= 18) {
        level = msg('astra-level-expert', '专家级');
      } else if (totalScore >= 14) {
        level = msg('astra-level-advanced', '高级');
      } else if (totalScore >= 10) {
        level = msg('astra-level-intermediate', '中级');
      } else if (totalScore >= 6) {
        level = msg('astra-level-developing', '发展中');
      }
      document.getElementById('saDrScratchScoreLevel').textContent = msg('astra-eval-level', '评估等级：') + level;
      
      // 更新评分详情
      const detailsHTML = labels.map(label => `
        <div class="sa-analyze-score-item" style="display: flex; align-items: center; gap: 10px; margin-bottom: 8px;">
          <div class="sa-analyze-score-label" style="flex: 1; font-size: 12px;">${label}</div>
          <div class="sa-analyze-score-bar" style="flex: 2; height: 8px; background: var(--ui-black-transparent, rgba(255,255,255,0.2)); border-radius: 4px; overflow: hidden;">
            <div class="sa-analyze-score-fill" style="height: 100%; width: ${(scores[label] / 3) * 100}%; background: #4d97ff; border-radius: 4px;"></div>
          </div>
          <div class="sa-analyze-score-value" style="width: 40px; text-align: right; font-size: 12px;">${scores[label]}/3</div>
        </div>
      `).join('');
      
      const detailsContainer = document.getElementById('saDrScratchDetails');
      const summaryHTML = detailsContainer.querySelector('.sa-analyze-score-summary')?.outerHTML || detailsContainer.innerHTML;
      detailsContainer.innerHTML = summaryHTML + detailsHTML;
      
      // 销毁现有图表
      if (drScratchChartInstance) {
        drScratchChartInstance.destroy();
        drScratchChartInstance = null;
      }
      
      // 创建雷达图
      drScratchChartInstance = new Chart(ctx, {
        type: 'radar',
        data: {
          labels: labels,
          datasets: [{
            label: msg('astra-computational-thinking', '计算思维评分'),
            data: data,
            backgroundColor: 'rgba(77, 151, 255, 0.2)',
            borderColor: '#4d97ff',
            borderWidth: 2,
            pointBackgroundColor: '#4d97ff',
            pointBorderColor: '#fff',
            pointHoverBackgroundColor: '#fff',
            pointHoverBorderColor: '#4d97ff'
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: {
            r: {
              beginAtZero: true,
              max: 3,
              ticks: {
                stepSize: 1
              }
            }
          },
          plugins: {
            legend: {
              display: false
            }
          }
        }
      });
    };
    
    // 显示数学逻辑评分
    const displayMathLogicScores = (scores) => {
      const canvas = document.getElementById('saMathLogicChart');
      if (!canvas) return;
      
      const ctx = canvas.getContext('2d');
      try { window.Chart.defaults.color = (window.__saIsDark ? '#e6e6e6' : '#333'); } catch (e) {}
      
      const labels = Object.keys(scores);
      const data = Object.values(scores);
      const totalScore = data.reduce((sum, val) => sum + val, 0);
      
      // 更新总分
      document.getElementById('saMathTotalScore').textContent = totalScore;
      
      // 计算等级
      let level = msg('astra-level-primary', '初级');
      if (totalScore >= 20) {
        level = msg('astra-level-advanced', '高级');
      } else if (totalScore >= 10) {
        level = msg('astra-level-intermediate', '中级');
      } else if (totalScore >= 5) {
        level = msg('astra-level-developing', '发展中');
      }
      document.getElementById('saMathScoreLevel').textContent = msg('astra-eval-level', '评估等级：') + level;
      
      // 更新评分详情
      const detailsHTML = labels.map(label => `
        <div class="sa-analyze-score-item" style="display: flex; align-items: center; gap: 10px; margin-bottom: 8px;">
          <div class="sa-analyze-score-label" style="flex: 1; font-size: 12px;">${label}</div>
          <div class="sa-analyze-score-value" style="width: 60px; text-align: right; font-size: 12px;">${scores[label]} </div>
        </div>
      `).join('');
      
      const detailsContainer = document.getElementById('saMathLogicDetails');
      const summaryHTML = detailsContainer.querySelector('.sa-analyze-score-summary')?.outerHTML || detailsContainer.innerHTML;
      detailsContainer.innerHTML = summaryHTML + detailsHTML;
      
      // 销毁现有图表
      if (mathLogicChartInstance) {
        mathLogicChartInstance.destroy();
        mathLogicChartInstance = null;
      }
      
      // 数据标准化
      const maxValue = Math.max(...data, 1);
      const normalizedData = data.map(value => value / maxValue);
      
      // 创建雷达图
      mathLogicChartInstance = new Chart(ctx, {
        type: 'radar',
        data: {
          labels: labels,
          datasets: [{
            label: msg('astra-relative-strength', '相对强度'),
            data: normalizedData,
            backgroundColor: 'rgba(230, 81, 0, 0.2)',
            borderColor: '#E65100',
            borderWidth: 2,
            pointBackgroundColor: '#E65100',
            pointBorderColor: '#fff',
            pointHoverBackgroundColor: '#fff',
            pointHoverBorderColor: '#E65100'
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: {
            r: {
              beginAtZero: true,
              max: 1,
              ticks: {
                stepSize: 0.2
              }
            }
          },
          plugins: {
            legend: {
              display: false
            },
            tooltip: {
              callbacks: {
                label: function(context) {
                  const label = context.label || '';
                  const rawValue = data[context.dataIndex];
                  return `${label}: ${rawValue} `;
                }
              }
            }
          }
        }
      });
    };
    
    // 显示扩展列表
    const displayExtensions = (extensions) => {
      const extensionList = document.getElementById('saExtensionList');
      
      if (extensions.length === 0) {
        extensionList.innerHTML = '<p>' + msg('astra-no-extensions', '未使用扩展') + '</p>';
        return;
      }
      
      let html = '<div class="sa-analyze-extensions-grid" style="display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 15px;">';
      
      extensions.forEach(extension => {
        const color = extension.color || '#888888';
        html += `
          <div class="sa-analyze-extension-item" style="display: flex; align-items: center; gap: 10px; padding: 12px; background: var(--ui-black-transparent, rgba(255,255,255,0.1)); border-radius: 6px;">
            <div class="sa-analyze-extension-color" style="width: 12px; height: 12px; border-radius: 50%; background-color: ${color};"></div>
            <div style="flex: 1;">
              <div class="sa-analyze-extension-name" style="font-weight: 500; margin-bottom: 2px;">${extension.name}</div>
              <div class="sa-analyze-extension-count" style="font-size: 12px; color: var(--ui-black-transparent, #999);">${extension.blocks.length} ${msg('astra-blocks-unit','个积木')}</div>
            </div>
          </div>
        `;
      });
      
      html += '</div>';
      extensionList.innerHTML = html;
    };
    
    // 更新AstraEditor分析结果
    const updateAstraAnalysisResults = async (analysis) => {
      if (!analysis) return;
      
      // 更新统计数据
      const statsGrid = document.getElementById('saStatsGrid');
      statsGrid.innerHTML = `
        <div class="sa-analyze-stat">
          <div class="sa-analyze-stat-value">${analysis.totalBlocks}</div>
          <div class="sa-analyze-stat-label">${msg('astra-total-code-blocks','总代码块数')}</div>
        </div>
        <div class="sa-analyze-stat">
          <div class="sa-analyze-stat-value">${analysis.effectiveBlocks}</div>
          <div class="sa-analyze-stat-label">${msg('astra-effective-blocks','有效积木')}</div>
        </div>
        <div class="sa-analyze-stat">
          <div class="sa-analyze-stat-value">${analysis.functionDefinitions}</div>
          <div class="sa-analyze-stat-label">${msg('astra-function-defs','函数定义')}</div>
        </div>
        <div class="sa-analyze-stat">
          <div class="sa-analyze-stat-value">${analysis.sprites}</div>
          <div class="sa-analyze-stat-label">${msg('astra-sprites','角色')}</div>
        </div>
        <div class="sa-analyze-stat">
          <div class="sa-analyze-stat-value">${analysis.costumeCount}</div>
          <div class="sa-analyze-stat-label">${msg('astra-costumes','造型')}</div>
        </div>
        <div class="sa-analyze-stat">
          <div class="sa-analyze-stat-value">${analysis.soundCount}</div>
          <div class="sa-analyze-stat-label">${msg('astra-sounds','声音')}</div>
        </div>
        <div class="sa-analyze-stat">
          <div class="sa-analyze-stat-value">${analysis.variableCount}</div>
          <div class="sa-analyze-stat-label">${msg('astra-variables','变量')}</div>
        </div>
        <div class="sa-analyze-stat">
          <div class="sa-analyze-stat-value">${analysis.listCount}</div>
          <div class="sa-analyze-stat-label">${msg('astra-lists','列表')}</div>
        </div>
        <div class="sa-analyze-stat">
          <div class="sa-analyze-stat-value">${analysis.extensions.length}</div>
          <div class="sa-analyze-stat-label">${msg('astra-extensions','扩展')}</div>
        </div>
      `;
      
      // 更新代码类型分布图
      displayCodeTypeChart(analysis);
      window.__saLastAnalysis = analysis;
      
      // 计算并更新Dr.Scratch评分
      const projectJSON = JSON.parse(vm.toJSON());
      const drScratchScores = calculateDrScratchScores(projectJSON);
      displayDrScratchScores(drScratchScores);
      window.__saLastDr = drScratchScores;
      
      // 计算并更新数学逻辑评分
      const mathLogicScores = calculateMathLogicScores(projectJSON);
      displayMathLogicScores(mathLogicScores);
      window.__saLastMath = mathLogicScores;
      
      // 更新扩展列表
      displayExtensions(analysis.extensions);
      
      // 显示结果，隐藏加载
      document.getElementById('saAnalyzeLoading').style.display = 'none';
      document.getElementById('saAnalyzeResults').style.display = 'block';
    };
    
    // Switch mode function
    const switchMode = (mode) => {
      currentMode = mode;
      updateWindowContent();
    };
    
    // Create a function to update the window content
    const updateWindowContent = () => {
      const content = document.createElement('div');
      content.className = 'sa-block-count-window-content';
      content.style.cssText = `
        height: 100%;
        overflow-y: auto;
        box-sizing: border-box;
      `;
      
      // 添加旋转动画样式
      const style = document.createElement('style');
      style.textContent = `
        @keyframes spin {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(360deg); }
        }
        
        .sa-analyze-score-item {
          display: flex;
          align-items: center;
          margin-bottom: 10px;
        }
        
        .sa-analyze-score-label {
          flex: 1;
          font-size: 12px;
        }
        
        .sa-analyze-score-bar {
          flex: 2;
          height: 6px;
          background: #333;
          border-radius: 3px;
          margin: 0 10px;
          overflow: hidden;
        }
        
        .sa-analyze-score-fill {
          height: 100%;
          background: #4d97ff;
          transition: width 0.3s ease;
        }
        
        .sa-analyze-score-value {
          width: 40px;
          text-align: right;
          font-size: 12px;
        }
        
        .sa-analyze-extensions-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
          gap: 15px;
        }
        
        .sa-analyze-extension-item {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 10px;
          background: #2c3e50;
          border-radius: 6px;
        }
        
        .sa-analyze-extension-color {
          width: 12px;
          height: 12px;
          border-radius: 50%;
        }
        
        .sa-analyze-extension-name {
          flex: 1;
          font-size: 12px;
        }
        
        .sa-analyze-extension-count {
          font-size: 10px;
          color: #999;
        }
      `;
      content.appendChild(style);
      // Astra 积木分析 - 深色模式适配

      // 深色模式适配（基于编辑器主题前景色亮度判定，兼容所有深色主题，并随主题切换实时更新）
      const saIsDarkMode = () => {
        const fg = getComputedStyle(document.documentElement).getPropertyValue('--ui-modal-foreground').trim();
        if (!fg) return false;
        let r = 0, g = 0, b = 0;
        if (fg.startsWith('#')) {
          const h = fg.slice(1);
          r = parseInt(h.substr(0, 2), 16);
          g = parseInt(h.substr(2, 2), 16);
          b = parseInt(h.substr(4, 2), 16);
        } else if (fg.startsWith('rgb')) {
          const m = fg.match(/\d+/g);
          if (m && m.length >= 3) { r = +m[0]; g = +m[1]; b = +m[2]; }
        } else {
          return false;
        }
        const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        return lum > 0.5;
      };
      const saApplyDark = () => {
        const dark = saIsDarkMode();
        window.__saIsDark = dark;
        document.body.classList.toggle('sa-dark', dark);
        if (window.__saLastAnalysis) {
          try {
            displayCodeTypeChart(window.__saLastAnalysis);
            if (window.__saLastDr) displayDrScratchScores(window.__saLastDr);
            if (window.__saLastMath) displayMathLogicScores(window.__saLastMath);
          } catch (e) {}
        }
      };
      saApplyDark();
      if (!window.__saThemeObserver) {
        window.__saThemeObserver = new MutationObserver(saApplyDark);
        window.__saThemeObserver.observe(document.documentElement, {attributes: true, attributeFilter: ['data-gui-theme']});
      }
      const darkStyle = document.createElement('style');
      darkStyle.textContent = `
        .sa-block-count-window-content { color: #333; }
        .sa-block-count-window-content h2,
        .sa-block-count-window-content h3,
        .sa-block-count-window-content h4 { color: #333 !important; }
        .sa-block-count-window-content .sa-analyze-loading p { color: #666 !important; }
        /* 图表容器：浅色用浅底深字，深色用深底浅字 */
        .sa-block-count-window-content div[style*="ui-secondary"] { background: #f5f5f5 !important; }
        .sa-block-count-window-content div[style*="ui-modal-foreground"] { color: #333 !important; }
        .sa-dark .sa-block-count-window-content,
        .sa-dark .sa-block-count-window-content { color: #e6e6e6 !important; }
        .sa-dark .sa-block-count-window-content h2,
        .sa-dark .sa-block-count-window-content h3,
        .sa-dark .sa-block-count-window-content h4,
        .sa-dark .sa-block-count-window-content h2,
        .sa-dark .sa-block-count-window-content h3,
        .sa-dark .sa-block-count-window-content h4 { color: #e6e6e6 !important; }
        .sa-dark .sa-block-count-window-content .sa-analyze-loading p,
        .sa-dark .sa-block-count-window-content .sa-analyze-loading p { color: #aaa !important; }
        .sa-dark .sa-block-count-window-content div[style*="ui-secondary"],
        .sa-dark .sa-block-count-window-content div[style*="ui-secondary"] { background: #23252b !important; }
        .sa-dark .sa-block-count-window-content div[style*="ui-modal-foreground"],
        .sa-dark .sa-block-count-window-content div[style*="ui-modal-foreground"] { color: #e6e6e6 !important; }
        /* 扩展项/进度条硬编码深色，深浅皆可读 */
        .sa-block-count-window-content .sa-analyze-extension-item { background: rgba(255,255,255,0.08) !important; }
        .sa-dark .sa-block-count-window-content .sa-analyze-extension-item,
        .sa-dark .sa-block-count-window-content .sa-analyze-extension-item { background: #2c3e50 !important; }
        .sa-block-count-window-content .sa-analyze-score-bar { background: #ddd !important; }
        .sa-dark .sa-block-count-window-content .sa-analyze-score-bar,
        .sa-dark .sa-block-count-window-content .sa-analyze-score-bar { background: #444 !important; }
        /* 深色：标题与大文字改为明亮色，确保明显（置于末尾，覆盖上面的灰色） */
        .sa-dark .sa-block-count-window-content h2,
        .sa-dark .sa-block-count-window-content h3,
        .sa-dark .sa-block-count-window-content h4 { color: #ffffff !important; }
        .sa-dark .sa-block-count-window-content .sa-analyze-score-label,
        .sa-dark .sa-block-count-window-content .sa-analyze-score-value,
        .sa-dark .sa-block-count-window-content .sa-analyze-stat-label,
        .sa-dark .sa-block-count-window-content .sa-analyze-stat-value,
        .sa-dark .sa-block-count-window-content .sa-analyze-extension-name,
        .sa-dark .sa-block-count-window-content .sa-analyze-extension-count { color: #f0f0f0 !important; }
      `;
      content.appendChild(darkStyle);

      
      // 顶部两个分析切换按钮：样式对齐「扩展编辑器」窗口顶部两个 tab
      // ─────────────────────────────────────────────────────────────
      // Bilup 完整版分析（带左侧栏，非精简版）
      // 移植自 Bilup/scratch-gui 的 menu-bar/project-analysis.jsx，
      // 数据计算沿用其 project-analysis-data.js 的 analyzeProject 逻辑。
      // ─────────────────────────────────────────────────────────────
      // ─────────────────────────────────────────────────────────────
      // Bilup 完整版分析（带左侧栏，非精简版）— 完整移植自
      // Bilup/scratch-gui: menu-bar/project-analysis.jsx + project-analysis.css
      // + modal-sidebar.css + lib/menu-bar/project-analysis-data.js
      // 样式见 style.css 中的 bl-pa-* / bl-ms-* 类。
      // ─────────────────────────────────────────────────────────────
      const BILUP_CATEGORY_COLORS = {
        motion: '#4c97ff', looks: '#9966ff', sound: '#cf63cf', event: '#ffbf00',
        control: '#ffab19', sensing: '#5cb1d6', operators: '#59c059', data: '#ff8c1a',
        procedures: '#ff6680', pen: '#0fbd8c'
      };
      const BILUP_KNOWN_CATS = new Set(Object.keys(BILUP_CATEGORY_COLORS));
      const BILUP_CAT_ALIAS = {operator: 'operators'};
      const BILUP_SCRIPT_LABEL_KEYS = {
        event_whenflagclicked: 'script-flag',
        event_whenkeypressed: 'script-key',
        event_whenthisspriteclicked: 'script-sprite-clicked',
        event_whenstageclicked: 'script-stage-clicked',
        event_whenbroadcastreceived: 'script-broadcast',
        control_start_as_clone: 'script-clone',
        procedures_definition: 'script-custom-block'
      };
      const BILUP_HUMANIZE = {
        event_whenflagclicked: 'Green flag', event_whenkeypressed: 'Key pressed',
        event_whenthisspriteclicked: 'Sprite clicked', event_whenstageclicked: 'Stage clicked',
        event_whenbroadcastreceived: 'Broadcast received', control_start_as_clone: 'Clone starts',
        procedures_definition: 'Custom block'
      };
      const bilupHumanize = opcode => {
        if (BILUP_HUMANIZE[opcode]) return BILUP_HUMANIZE[opcode];
        const name = (String(opcode).split('_').slice(1).join(' ') || opcode)
          .replace(/([a-z])([A-Z])/g, '$1 $2');
        return name.charAt(0).toUpperCase() + name.slice(1);
      };
      const bilupNormalizeCat = c => String(c).toLowerCase().replace(/[^a-z0-9]/g, '');
      const bilupCategoryLabel = category => {
        const id = BILUP_CAT_ALIAS[category] || category;
        const exact = 'category-' + id;
        if (BILUP_KNOWN_CATS.has(id)) return msg(exact, bilupHumanize(category));
        const normKey = 'category-' + bilupNormalizeCat(id);
        const val = msg(normKey);
        if (val && val !== normKey) return val;
        return msg(exact, bilupHumanize(category)) || bilupHumanize(category);
      };
      const bilupScriptLabel = script => {
        const key = BILUP_SCRIPT_LABEL_KEYS[script.opcode];
        return key ? (msg(key, script.label) || script.label) : script.label;
      };
      const bilupLevelFor = score => {
        if (score >= 60) return {id: 'high', label: 'level-high'};
        if (score >= 30) return {id: 'medium', label: 'level-medium'};
        return {id: 'low', label: 'level-low'};
      };
      const BILUP_CONDITIONALS = new Set(['control_if', 'control_if_else', 'control_switch']);
      const BILUP_LOOPS = new Set(['control_repeat', 'control_repeat_until', 'control_forever', 'control_while', 'control_for_each']);
      const bilupClamp = (v, max) => Math.min(max, Math.round(v));
      const bilupAnalyzeScript = (blocks, rootId) => {
        const visited = new Set();
        let length = 0, maxDepth = 0, controlCount = 0;
        const walk = (firstId, depth) => {
          let blockId = firstId;
          while (blockId && !visited.has(blockId)) {
            visited.add(blockId);
            const block = blocks[blockId];
            if (!block) break;
            if (!block.shadow) {
              length++;
              maxDepth = Math.max(maxDepth, depth);
              if (BILUP_CONDITIONALS.has(block.opcode) || BILUP_LOOPS.has(block.opcode)) controlCount++;
            }
            for (const entry of Object.entries(block.inputs || {})) {
              const input = entry[1];
              if (input && input.block) walk(input.block, entry[0].startsWith('SUBSTACK') ? depth + 1 : depth);
            }
            blockId = block.next;
          }
        };
        walk(rootId, 0);
        return {length, maxDepth, controlCount};
      };
      const bilupAnalyze = () => {
        const runtime = vm.runtime;
        const targets = (runtime.targets || []).filter(t =>
          t && t.blocks && t.blocks._blocks && t.isOriginal !== false);
        const categories = Object.create(null);
        const variables = new Map();
        const scripts = [];
        const targetMetrics = [];
        let blockCount = 0, costumeCount = 0, soundCount = 0;
        let conditionalCount = 0, loopCount = 0, eventCount = 0;
        let customCallCount = 0, customDefinitionCount = 0;
        for (const t of targets) {
          const blocks = t.blocks._blocks;
          const visible = Object.values(blocks).filter(b => !b.shadow);
          let scriptIds = [];
          if (typeof t.blocks.getScripts === 'function') scriptIds = t.blocks.getScripts();
          else scriptIds = visible.filter(b => !b.parent).map(b => b.id);
          const name = typeof t.getName === 'function' ? t.getName() : (t.sprite && t.sprite.name) || 'Sprite';
          const targetScripts = [];
          blockCount += visible.length;
          costumeCount += (t.sprite && t.sprite.costumes) ? t.sprite.costumes.length : 0;
          soundCount += (t.sprite && t.sprite.sounds) ? t.sprite.sounds.length : 0;
          for (const variable of Object.values(t.variables || {})) variables.set(variable.id, variable);
          for (const b of visible) {
            const opcode = b.opcode || '';
            const cat = opcode.split('_')[0] || 'other';
            categories[cat] = (categories[cat] || 0) + 1;
            if (BILUP_CONDITIONALS.has(opcode)) conditionalCount++;
            if (BILUP_LOOPS.has(opcode)) loopCount++;
            if (opcode.startsWith('event_')) eventCount++;
            if (opcode === 'procedures_call') customCallCount++;
            if (opcode === 'procedures_definition') customDefinitionCount++;
          }
          for (const rootId of scriptIds) {
            const root = blocks[rootId];
            if (!root || root.shadow) continue;
            const shape = bilupAnalyzeScript(blocks, rootId);
            const script = {
              ...shape,
              id: rootId, opcode: root.opcode, targetId: t.id, targetName: name,
              label: bilupHumanize(root.opcode),
              score: shape.length + (shape.controlCount * 4) + (shape.maxDepth * 8)
            };
            scripts.push(script);
            targetScripts.push(script);
          }
          targetMetrics.push({
            id: t.id, name, isStage: !!t.isStage, blocks: visible.length,
            scripts: targetScripts.length,
            costumes: (t.sprite && t.sprite.costumes) ? t.sprite.costumes.length : 0,
            sounds: (t.sprite && t.sprite.sounds) ? t.sprite.sounds.length : 0
          });
        }
        const scriptCount = scripts.length;
        const maxDepth = scripts.reduce((max, s) => Math.max(max, s.maxDepth), 0);
        const averageDepth = scriptCount ? scripts.reduce((sum, s) => sum + s.maxDepth, 0) / scriptCount : 0;
        const longestScript = scripts.reduce((max, s) => Math.max(max, s.length), 0);
        const scoreParts = {
          size: bilupClamp(blockCount / 20, 25),
          structure: bilupClamp(scriptCount / 3, 20),
          flow: bilupClamp(((conditionalCount * 2) + loopCount) / 3, 25),
          nesting: bilupClamp((maxDepth * 3) + averageDepth, 15),
          length: bilupClamp(Math.max(0, longestScript - 10) / 3, 15)
        };
        const complexityScore = Object.keys(scoreParts).reduce((sum, k) => sum + scoreParts[k], 0);
        const scalarCount = [...variables.values()].filter(v => !v.type).length;
        const listCount = [...variables.values()].filter(v => v.type === 'list').length;
        const recommendations = [];
        if (maxDepth >= 4) recommendations.push({id: 'nesting', count: scripts.filter(s => s.maxDepth >= 4).length});
        if (longestScript >= 40) recommendations.push({id: 'length', count: scripts.filter(s => s.length >= 40).length});
        if (blockCount >= 100 && customDefinitionCount === 0) recommendations.push({id: 'custom-blocks'});
        if (scriptCount >= 30) recommendations.push({id: 'scripts', count: scriptCount});
        return {
          blockCount, scriptCount, spriteCount: targetMetrics.filter(t => !t.isStage).length,
          costumeCount, soundCount, scalarCount, listCount, conditionalCount, loopCount,
          eventCount, customCallCount, customDefinitionCount, maxDepth,
          averageDepth: Math.round(averageDepth * 10) / 10, longestScript,
          complexityScore, scoreParts, recommendations,
          categories: Object.entries(categories).sort((a, b) => b[1] - a[1]),
          targets: targetMetrics.sort((a, b) => b.blocks - a.blocks),
          scripts: scripts.sort((a, b) => b.score - a.score)
        };
      };

      // lucide 风格内联 SVG 图标（避免依赖 lucide-react）
      const BILUP_ICONS = {
        layout: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
        blocks: '<path d="M10 4v4a2 2 0 0 0 2 2h4"/><path d="M18 4h2a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2"/><path d="M14 12v4a2 2 0 0 0 2 2h4"/><path d="M18 18h2a2 2 0 0 0 2-2v-4a2 2 0 0 0-2-2h-2"/><rect x="2" y="2" width="8" height="8" rx="1"/><rect x="2" y="14" width="8" height="8" rx="1"/>',
        filecode: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="m10 13-2 2 2 2"/><path d="m14 13 2 2-2 2"/>',
        shapes: '<circle cx="8" cy="8" r="5"/><rect x="11" y="11" width="10" height="10" rx="1"/>',
        refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
        zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
        repeat: '<path d="m2 9 3-3 3 3"/><path d="M13 18H8a2 2 0 0 1-2-2V6"/><path d="m22 15-3 3-3-3"/><path d="M11 6h5a2 2 0 0 1 2 2v10"/>',
        branch: '<path d="M6 3v12"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',
        layers: '<path d="m12 2 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/>',
        lightbulb: '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5A4.61 4.61 0 0 1 8.91 14"/>',
        check: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
        chevron: '<path d="m9 18 6-6-6-6"/>',
        image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
        music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>'
      };
      const bilupIcon = (name, size, cls) =>
        `<svg class="${cls || ''}" width="${size || 16}" height="${size || 16}" viewBox="0 0 24 24" ` +
        `fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ` +
        `aria-hidden="true">${BILUP_ICONS[name] || ''}</svg>`;

      const renderBilupAnalysis = mount => {
        const m = bilupAnalyze();
        const esc = s => String(s).replace(/[&<>"']/g, c =>
          ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
        const hasBlocks = m.blockCount > 0;
        const level = bilupLevelFor(m.complexityScore);
        const sprites = m.targets.filter(t => !t.isStage);
        const sections = [
          {id: 'overview', label: msg('overview', 'Overview'), icon: 'layout'},
          {id: 'code', label: msg('code', 'Code'), icon: 'blocks', ...(m.blockCount ? {count: m.blockCount} : {})},
          {id: 'scripts', label: msg('total-scripts', 'Scripts'), icon: 'filecode', ...(m.scriptCount ? {count: m.scriptCount} : {})},
          {id: 'sprites', label: msg('total-sprites', 'Sprites'), icon: 'shapes', ...(m.spriteCount ? {count: m.spriteCount} : {})}
        ];
        let activeSection = 'overview';

        const emptyState = (iconName, title, help) =>
          `<div class="bl-pa-empty-state"><span class="bl-pa-empty-icon">${bilupIcon(iconName, 26)}</span>` +
          `<strong>${esc(title)}</strong><p>${esc(help)}</p></div>`;
        const pageHeader = (title, subtitle) =>
          `<header class="bl-pa-page-header"><h1>${esc(title)}</h1>` +
          (subtitle ? `<p>${esc(subtitle)}</p>` : '') + `</header>`;
        const metricTile = (iconName, label, value) =>
          `<div class="bl-pa-metric-tile">${bilupIcon(iconName, 16, 'bl-pa-metric-icon')}` +
          `<strong class="bl-pa-metric-value">${esc(value)}</strong>` +
          `<span class="bl-pa-metric-label">${esc(label)}</span></div>`;
        const sectionHeading = (iconName, text) =>
          `<h2 class="bl-pa-section-heading">${bilupIcon(iconName, 16)}${esc(text)}</h2>`;

        const renderPageInner = () => {
          if (activeSection === 'code') {
            if (!hasBlocks) return pageHeader(msg('code', 'Code')) +
              emptyState('blocks', msg('empty-code-title', 'Nothing to break down yet'), msg('empty-code-help', 'Block categories appear after you add the first block.'));
            const largest = m.categories.length ? m.categories[0][1] : 1;
            let html = pageHeader(msg('code', 'Code'));
            html += `<div class="bl-pa-metric-grid">` +
              metricTile('zap', msg('event-blocks', 'Events'), m.eventCount) +
              metricTile('repeat', msg('loop-blocks', 'Loops'), m.loopCount) +
              metricTile('branch', msg('conditional-blocks', 'Conditionals'), m.conditionalCount) +
              metricTile('blocks', msg('custom-blocks', 'Custom Blocks'), m.customDefinitionCount) + `</div>`;
            html += `<section class="bl-pa-panel">` + sectionHeading('blocks', msg('block-distribution', 'Block distribution')) +
              `<div class="bl-pa-bars">` +
              m.categories.map(([cat, count]) => {
                const color = BILUP_CATEGORY_COLORS[cat] || '#6b7280';
                return `<div class="bl-pa-bar-row"><span class="bl-pa-bar-label">${esc(bilupCategoryLabel(cat))}</span>` +
                  `<span class="bl-pa-bar-track"><span class="bl-pa-bar-fill" style="--bar-color:${color};width:${(count / largest * 100).toFixed(1)}%"></span></span>` +
                  `<strong class="bl-pa-bar-value">${count}</strong></div>`;
              }).join('') + `</div></section>`;
            return html;
          }
          if (activeSection === 'scripts') {
            let html = pageHeader(msg('total-scripts', 'Scripts'), m.scripts.length ? msg('scripts-help', 'Select a script to open it in the editor.') : null);
            if (!m.scripts.length) return html + emptyState('filecode', msg('empty-scripts-title', 'No scripts yet'), msg('empty-scripts-help', 'Connect blocks under a hat block to create a script.'));
            html += `<div class="bl-pa-list">` + m.scripts.slice(0, 8).map(s =>
              `<button type="button" class="bl-pa-row" data-script-id="${esc(s.id)}" data-target-id="${esc(s.targetId)}">` +
              `<span class="bl-pa-row-icon">${bilupIcon('filecode', 16)}</span>` +
              `<span class="bl-pa-row-main"><strong>${esc(s.targetName)}</strong><small>${esc(bilupScriptLabel(s))}</small></span>` +
              `<span class="bl-pa-chip">${esc(msg('blocks-value', {count: s.length}) || (s.length + ' blocks'))}</span>` +
              `<span class="bl-pa-chip">${esc(msg('depth-value', {count: s.maxDepth}) || ('Depth ' + s.maxDepth))}</span>` +
              `${bilupIcon('chevron', 16, 'bl-pa-row-chevron')}</button>`).join('') + `</div>`;
            return html;
          }
          if (activeSection === 'sprites') {
            let html = pageHeader(msg('total-sprites', 'Sprites'));
            if (!sprites.length) return html + emptyState('shapes', msg('empty-sprites-title', 'No sprites yet'), msg('empty-sprites-help', 'Add a sprite to compare how many blocks each one uses.'));
            html += `<div class="bl-pa-list">` + sprites.map(s =>
              `<div class="bl-pa-row"><span class="bl-pa-row-icon">${bilupIcon('shapes', 16)}</span>` +
              `<span class="bl-pa-row-main"><strong>${esc(s.name)}</strong></span>` +
              `<span class="bl-pa-chip">${esc(msg('blocks-value', {count: s.blocks}) || (s.blocks + ' blocks'))}</span>` +
              `<span class="bl-pa-chip">${esc(msg('scripts-value', {count: s.scripts}) || (s.scripts + ' scripts'))}</span></div>`).join('') + `</div>`;
            return html;
          }
          // overview
          let html = pageHeader(msg('overview', 'Overview'), hasBlocks ?
            msg('summary-inline', {blocks: m.blockCount, sprites: m.spriteCount, scripts: m.scriptCount}) : null);
          if (!hasBlocks) {
            html += emptyState('blocks', msg('empty-title', 'No blocks yet'), msg('empty-help', 'Add blocks to a sprite and the analysis will update.'));
            html += `<div class="bl-pa-empty-meta">`;
            if (m.spriteCount > 0) html += `<span>${bilupIcon('shapes', 14)}${esc(msg('sprites-value', {count: m.spriteCount}) || (m.spriteCount + ' sprites'))}</span>`;
            if (m.costumeCount > 0) html += `<span>${bilupIcon('image', 14)}${esc(msg('costumes', {num: m.costumeCount}) || (m.costumeCount + ' costumes'))}</span>`;
            if (m.soundCount > 0) html += `<span>${bilupIcon('music', 14)}${esc(msg('sounds', {num: m.soundCount}) || (m.soundCount + ' sounds'))}</span>`;
            html += `</div>`;
            return html;
          }
          const levelLabel = msg(level.label, level.id) || level.id;
          html += `<section class="bl-pa-score-card bl-pa-level-${level.id}">` +
            `<div class="bl-pa-score-ring" style="--score:${m.complexityScore}%" title="${esc(msg('score-help', 'Based on project size, script count, control flow, nesting, and script length.'))}">` +
            `<span class="bl-pa-score-center"><strong>${m.complexityScore}</strong><small>${esc(msg('out-of-100', '/ 100'))}</small></span></div>` +
            `<div class="bl-pa-score-text"><span class="bl-pa-score-label">${esc(msg('complexity-score', 'Complexity Score'))}</span>` +
            `<strong class="bl-pa-score-level">${esc(msg('level-summary', {level: levelLabel}) || (levelLabel + ' complexity'))}</strong></div></section>`;
          html += `<div class="bl-pa-metric-grid">` +
            metricTile('blocks', msg('total-blocks', 'Total Blocks'), m.blockCount) +
            metricTile('filecode', msg('total-scripts', 'Scripts'), m.scriptCount) +
            metricTile('shapes', msg('total-sprites', 'Sprites'), m.spriteCount) +
            metricTile('layers', msg('max-nesting', 'Max Nesting'), m.maxDepth) + `</div>`;
          html += `<section class="bl-pa-panel">` + sectionHeading('lightbulb', msg('recommendations', 'Recommendations'));
          if (m.recommendations.length) {
            html += `<div class="bl-pa-recommendations">` + m.recommendations.map(r => {
              const title = msg('recommend-' + r.id + '-title') || bilupHumanize(r.id);
              const detail = msg('recommend-' + r.id + '-detail', {count: r.count || 0}) || '';
              return `<div class="bl-pa-recommendation">${bilupIcon('lightbulb', 15, 'bl-pa-recommendation-icon')}` +
                `<span><strong>${esc(title)}</strong><small>${esc(detail)}</small></span></div>`;
            }).join('') + `</div>`;
          } else {
            html += `<div class="bl-pa-recommendation bl-pa-good-note">${bilupIcon('check', 15, 'bl-pa-recommendation-icon')}` +
              `<span><strong>${esc(msg('balanced-title', 'No obvious hotspots'))}</strong>` +
              `<small>${esc(msg('balanced-detail', 'Script length and nesting are within the current guidance thresholds.'))}</small></span></div>`;
          }
          html += `</section>`;
          return html;
        };

        const layout = document.createElement('div');
        layout.className = 'bl-pa-layout';

        const sidebar = document.createElement('div');
        sidebar.className = 'bl-ms-sidebar';
        const items = document.createElement('div');
        items.className = 'bl-ms-items';
        const footer = document.createElement('div');
        footer.className = 'bl-ms-footer';
        const refreshBtn = document.createElement('button');
        refreshBtn.type = 'button';
        refreshBtn.className = 'bl-pa-refresh-button';
        refreshBtn.innerHTML = bilupIcon('refresh', 15) + `<span>${esc(msg('refresh', 'Refresh'))}</span>`;
        refreshBtn.onclick = () => renderPage();
        footer.appendChild(refreshBtn);

        const content = document.createElement('div');
        content.className = 'bl-pa-content bl-ms-content';
        const page = document.createElement('div');
        page.className = 'bl-pa-page';
        content.appendChild(page);

        const renderPage = () => {
          page.innerHTML = renderPageInner();
          [...items.children].forEach((btn, idx) => {
            if (sections[idx].id === activeSection) btn.classList.add('bl-ms-itemSelected');
            else btn.classList.remove('bl-ms-itemSelected');
          });
          page.querySelectorAll('.bl-pa-row[data-script-id]').forEach(row => {
            row.onclick = () => {
              const targetId = row.getAttribute('data-target-id');
              const scriptId = row.getAttribute('data-script-id');
              const target = vm.runtime.targets.find(t => String(t.id) === String(targetId));
              if (target && target.blocks && target.blocks._blocks[scriptId]) {
                try { target.blocks._blocks[scriptId].x = 0; } catch (e) {}
              }
            };
          });
        };

        sections.forEach(s => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'bl-ms-item';
          btn.innerHTML = bilupIcon(s.icon, 18, 'bl-ms-icon') +
            `<span class="bl-ms-label">${esc(s.label)}</span>` +
            (typeof s.count === 'number' ? `<span class="bl-ms-count">${s.count}</span>` : '');
          btn.onclick = () => { activeSection = s.id; renderPage(); };
          items.appendChild(btn);
        });

        sidebar.appendChild(items);
        sidebar.appendChild(footer);
        layout.appendChild(sidebar);
        layout.appendChild(content);
        mount.appendChild(layout);
        renderPage();
      };

      const buttonContainer = document.createElement('div');
      buttonContainer.style.cssText = `
        display: flex;
        border-bottom: 1px solid var(--ui-black-transparent, rgba(0, 0, 0, 0.12));
        background: var(--ui-secondary, #f5f5f5);
        padding: 0;
        margin: 0;
      `;

      const createAnalysisTab = (mode, label) => {
        const btn = document.createElement('button');
        btn.textContent = label;
        btn.style.cssText = `
          flex: 1;
          padding: 12px;
          border: none;
          background: ${currentMode === mode ? 'var(--ui-modal-background, #ffffff)' : 'var(--ui-secondary, #f5f5f5)'};
          border-bottom: ${currentMode === mode ? '3px solid var(--looks-secondary, #0066cc)' : '1px solid var(--ui-black-transparent, rgba(0, 0, 0, 0.12))'};
          color: var(--ui-modal-foreground, var(--text-primary, #1f2937));
          cursor: pointer;
          font-size: 14px;
          font-weight: 500;
          transition: background-color 0.2s;
        `;
        btn.onmouseover = () => {
          if (currentMode !== mode) {
            btn.style.background = 'var(--looks-transparent, rgba(0, 102, 204, 0.12))';
          }
        };
        btn.onmouseout = () => {
          if (currentMode !== mode) {
            btn.style.background = 'var(--ui-secondary, #f5f5f5)';
          }
        };
        btn.onclick = () => switchMode(mode);
        return btn;
      };

      const originalButton = createAnalysisTab('original', msg('astra-original-mode', '原版积木分析'));
      const astraButton = createAnalysisTab('astra', msg('astra-astra-mode', 'AstraEditor积木分析'));
      const bilupButton = createAnalysisTab('bilup', msg('bilup-analysis-tab', 'Bilup分析'));

      buttonContainer.appendChild(originalButton);
      buttonContainer.appendChild(astraButton);
      buttonContainer.appendChild(bilupButton);
      content.appendChild(buttonContainer);
      
      // Main content container
      const contentContainer = document.createElement('div');
      contentContainer.style.cssText = `
        padding: 20px;
      `;
      
      if (currentMode === 'bilup') {
        // Bilup 完整版分析（带左侧栏，非精简版）— 外层改为 flex 列布局，让完整分析占满剩余高度
        content.style.cssText = 'display:flex;flex-direction:column;height:100%;overflow:hidden;box-sizing:border-box;';
        buttonContainer.style.flexShrink = '0';
        contentContainer.style.cssText = 'flex:1;min-height:0;overflow:hidden;padding:0;';
        renderBilupAnalysis(contentContainer);
      } else if (currentMode === 'original') {
        // Determine complexity level for styling
        let complexityClass = 'sa-block-count-complexity-low';
        if (metrics.complexityScore > 100) {
          complexityClass = 'sa-block-count-complexity-high';
        } else if (metrics.complexityScore > 50) {
          complexityClass = 'sa-block-count-complexity-medium';
        }
        
        contentContainer.innerHTML = `
          <h2>${msg('complexity-title')}</h2>
          
          <div class="sa-block-count-stats-grid">
            <div class="sa-block-count-stat-card">
              <h3>${msg('basic-stats')}</h3>
              <div class="sa-block-count-stat-list">
                <div><strong>${msg('total-blocks')}:</strong> ${metrics.blockCount}</div>
                <div><strong>${msg('total-scripts')}:</strong> ${metrics.scriptCount}</div>
                <div><strong>${msg('total-sprites')}:</strong> ${metrics.spriteCount}</div>
                <div><strong>${msg('total-costumes')}:</strong> ${metrics.costumeCount}</div>
                <div><strong>${msg('total-sounds')}:</strong> ${metrics.soundCount}</div>
              </div>
            </div>
            
            <div class="sa-block-count-stat-card">
              <h3>${msg('complexity-metrics')}</h3>
              <div class="sa-block-count-stat-list">
                <div><strong>${msg('complexity-score')}:</strong> 
                  <span class="sa-block-count-complexity-score ${complexityClass}">${metrics.complexityScore}</span>
                </div>
                <div><strong>${msg('max-nesting')}:</strong> ${metrics.maxDepth}</div>
                <div><strong>${msg('avg-nesting')}:</strong> ${metrics.averageDepth}</div>
                <div><strong>${msg('longest-script')}:</strong> ${metrics.longestScript} ${msg('blocks-unit')}</div>
              </div>
            </div>
          </div>
          
          <div class="sa-block-count-block-types">
            <h3>${msg('block-types')}</h3>
            <div class="sa-block-count-types-grid">
              <div><strong>${msg('custom-blocks')}:</strong> ${metrics.customBlockCount}</div>
              <div><strong>${msg('conditional-blocks')}:</strong> ${metrics.conditionalBlockCount}</div>
              <div><strong>${msg('loop-blocks')}:</strong> ${metrics.loopBlockCount}</div>
              <div><strong>${msg('event-blocks')}:</strong> ${metrics.eventBlockCount}</div>
            </div>
          </div>
        `;
      } else {
        contentContainer.innerHTML = `
          <style>
            #saExportImageBtn:hover { filter: brightness(1.12); }
            #saExportImageBtn:active { filter: brightness(0.92); }
          </style>
          <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px;">
            <h2 style="margin: 0;">${msg('astra-project-analysis','项目分析')}</h2>
            <button id="saExportImageBtn" title="${msg('astra-export-image','导出结果为图片')}" style="width: 36px; height: 36px; display: inline-flex; align-items: center; justify-content: center; background: var(--looks-secondary, #0066cc); color: white; border: none; border-radius: 8px; cursor: pointer; transition: filter 0.2s;">
              <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z"/><circle cx="12" cy="13" r="3"/></svg>
            </button>
          </div>
          <div style="width: 100%; height: 1px; background: var(--ui-black-transparent, #e0e0e0); margin-bottom: 20px;"></div>
          
          <div class="sa-analyze-loading" id="saAnalyzeLoading">
            <div style="display: flex; flex-direction: column; align-items: center; padding: 40px;">
              <div style="border: 4px solid #f3f3f3; border-top: 4px solid #3498db; border-radius: 50%; width: 40px; height: 40px; animation: spin 1s linear infinite; margin-bottom: 20px;"></div>
              <p style="color: #666;">${msg('astra-analyzing','分析中...')}</p>
            </div>
          </div>
          <div class="sa-analyze-results" id="saAnalyzeResults" style="display: none;">
            <!-- 项目统计部分 -->
            <div style="margin-bottom: 30px;">
              <h3 style="margin-bottom: 15px; color: var(--ui-modal-foreground, #333);">${msg('astra-project-stats','项目统计')}</h3>
              <div class="sa-analyze-stats-grid" id="saStatsGrid" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(100px, 1fr)); gap: 15px;">
                <div style="background: #0fbd8c; padding: 15px; border-radius: 8px; text-align: center; color: white; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
                  <div style="font-size: 24px; font-weight: bold; margin-bottom: 5px;">-</div>
                  <div style="font-size: 12px;">${msg('astra-total-code-blocks','总代码块数')}</div>
                </div>
                <div style="background: #0fbd8c; padding: 15px; border-radius: 8px; text-align: center; color: white; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
                  <div style="font-size: 24px; font-weight: bold; margin-bottom: 5px;">-</div>
                  <div style="font-size: 12px;">${msg('astra-effective-blocks','有效积木')}</div>
                </div>
                <div style="background: #0fbd8c; padding: 15px; border-radius: 8px; text-align: center; color: white; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
                  <div style="font-size: 24px; font-weight: bold; margin-bottom: 5px;">-</div>
                  <div style="font-size: 12px;">${msg('astra-function-defs','函数定义')}</div>
                </div>
                <div style="background: #0fbd8c; padding: 15px; border-radius: 8px; text-align: center; color: white; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
                  <div style="font-size: 24px; font-weight: bold; margin-bottom: 5px;">-</div>
                  <div style="font-size: 12px;">${msg('astra-sprites','角色')}</div>
                </div>
                <div style="background: #0fbd8c; padding: 15px; border-radius: 8px; text-align: center; color: white; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
                  <div style="font-size: 24px; font-weight: bold; margin-bottom: 5px;">-</div>
                  <div style="font-size: 12px;">${msg('astra-costumes','造型')}</div>
                </div>
                <div style="background: #0fbd8c; padding: 15px; border-radius: 8px; text-align: center; color: white; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
                  <div style="font-size: 24px; font-weight: bold; margin-bottom: 5px;">-</div>
                  <div style="font-size: 12px;">${msg('astra-sounds','声音')}</div>
                </div>
                <div style="background: #0fbd8c; padding: 15px; border-radius: 8px; text-align: center; color: white; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
                  <div style="font-size: 24px; font-weight: bold; margin-bottom: 5px;">-</div>
                  <div style="font-size: 12px;">${msg('astra-variables','变量')}</div>
                </div>
                <div style="background: #0fbd8c; padding: 15px; border-radius: 8px; text-align: center; color: white; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
                  <div style="font-size: 24px; font-weight: bold; margin-bottom: 5px;">-</div>
                  <div style="font-size: 12px;">${msg('astra-lists','列表')}</div>
                </div>
                <div style="background: #0fbd8c; padding: 15px; border-radius: 8px; text-align: center; color: white; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
                  <div style="font-size: 24px; font-weight: bold; margin-bottom: 5px;">-</div>
                  <div style="font-size: 12px;">${msg('astra-extensions','扩展')}</div>
                </div>
              </div>
            </div>

            <!-- 代码类型分布 -->
            <div style="margin-bottom: 30px;">
              <h3 style="margin-bottom: 15px; color: var(--ui-modal-foreground, #333);">${msg('astra-block-distribution','积木分布')}</h3>
              <div style="background: var(--ui-secondary, #1a1a1a); padding: 20px; border-radius: 8px; height: 300px;">
                <canvas id="saCodeTypeChart" width="400" height="200"></canvas>
              </div>
            </div>

            <!-- Dr.Scratch评分系统 -->
            <div style="margin-bottom: 30px;">
              <h3 style="margin-bottom: 15px; color: var(--ui-modal-foreground, #333);">${msg('astra-dr-scratch-score','Dr.Scratch评分')}</h3>
              <div style="display: flex; gap: 20px; flex-wrap: wrap;">
                <div style="flex: 1; min-width: 300px; background: var(--ui-secondary, #1a1a1a); padding: 20px; border-radius: 8px; height: 350px;">
                  <canvas id="saDrScratchChart" width="400" height="300"></canvas>
                </div>
                <div style="flex: 1; min-width: 300px; background: var(--ui-secondary, #1a1a1a); padding: 20px; border-radius: 8px;">
                  <div id="saDrScratchDetails" style="color: var(--ui-modal-foreground, white);">
                    <div style="margin-bottom: 20px;">
                      <h4 style="margin-bottom: 10px;">${msg('astra-total-score','总分：')}<span id="saDrScratchTotalScore">0</span> / 21</h4>
                      <div id="saDrScratchScoreLevel" style="color: var(--ui-black-transparent, #999);">${msg('astra-eval-level-calc','评估等级：计算中...')}</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- 数学逻辑评估 -->
            <div style="margin-bottom: 30px;">
              <h3 style="margin-bottom: 15px; color: var(--ui-modal-foreground, #333);">${msg('astra-math-logic','数学逻辑评估')}</h3>
              <div style="display: flex; gap: 20px; flex-wrap: wrap;">
                <div style="flex: 1; min-width: 300px; background: var(--ui-secondary, #1a1a1a); padding: 20px; border-radius: 8px; height: 350px;">
                  <canvas id="saMathLogicChart" width="400" height="300"></canvas>
                </div>
                <div style="flex: 1; min-width: 300px; background: var(--ui-secondary, #1a1a1a); padding: 20px; border-radius: 8px;">
                  <div id="saMathLogicDetails" style="color: var(--ui-modal-foreground, white);">
                    <div style="margin-bottom: 20px;">
                      <h4 style="margin-bottom: 10px;">${msg('astra-math-total-score','数学总分：')}<span id="saMathTotalScore">0</span> ${msg('astra-blocks-unit','个积木')}</h4>
                      <div id="saMathScoreLevel" style="color: var(--ui-black-transparent, #999);">${msg('astra-eval-level-calc','评估等级：计算中...')}</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- 使用的扩展 -->
            <div style="margin-bottom: 20px;">
              <h3 style="margin-bottom: 15px; color: var(--ui-modal-foreground, #333);">${msg('astra-used-extensions','使用的扩展')}</h3>
              <div id="saExtensionList" style="background: var(--ui-secondary, #1a1a1a); padding: 20px; border-radius: 8px; color: var(--ui-modal-foreground, white);">
                <p>${msg('astra-loading','加载中...')}</p>
              </div>
            </div>
          </div>
        `;
        
        // 异步分析项目
        setTimeout(async () => {
          console.log('开始分析项目...');
          const analysis = await analyzeProject();
          console.log('分析完成:', analysis);
          await updateAstraAnalysisResults(analysis);
          console.log('结果更新完成');

          // 绑定导出图片按钮事件
          const exportBtn = document.getElementById('saExportImageBtn');
          if (exportBtn) {
            exportBtn.addEventListener('click', async () => {
              const resultsEl = document.getElementById('saAnalyzeResults');
              if (!resultsEl) return;

              exportBtn.disabled = true;
              exportBtn.style.opacity = '0.6';

              try {
                // 动态加载 html2canvas
                if (!window.html2canvas) {
                  await new Promise((resolve, reject) => {
                    const script = document.createElement('script');
                    script.src = 'https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js';
                    script.onload = resolve;
                    script.onerror = reject;
                    document.head.appendChild(script);
                  });
                }

                const canvas = await window.html2canvas(resultsEl, {
                  scale: 2,
                  useCORS: true,
                  backgroundColor: (window.__saIsDark ? '#23252b' : '#ffffff'),
                  logging: false
                });

                canvas.toBlob(blob => {
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `astra-analysis-${Date.now()}.png`;
                  document.body.appendChild(a);
                  a.click();
                  document.body.removeChild(a);
                  URL.revokeObjectURL(url);
                }, 'image/png');
              } catch (err) {
                console.error('导出图片失败:', err);
                alert(msg('astra-export-failed', '导出图片失败：') + err.message);
              } finally {
                exportBtn.disabled = false;
                exportBtn.style.opacity = '1';
              }
            });
          }
        }, 100);
      }
      
      content.appendChild(contentContainer);
      complexityWindow.setContent(content);
    };
    
    // Initial content update
    updateWindowContent();
    
    // Add language change listener
    languageChangeListener = (e) => {
      const nextLocale = e.detail && e.detail.next && e.detail.next.locales && e.detail.next.locales.locale;
      const prevLocale = e.detail && e.detail.prev && e.detail.prev.locales && e.detail.prev.locales.locale;
      if (nextLocale && nextLocale !== prevLocale) {
        updateWindowContent();
      }
    };
    addon.tab.redux.addEventListener('statechanged', languageChangeListener);
    
    // Add project change listener to update content when blocks change
    let debounce;
    const projectChangeListener = () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        // Re-calculate metrics and update content
        if (currentMode === 'original') {
          metrics = getProjectComplexity();
        }
        updateWindowContent();
      }, 1000);
    };
    vm.on("PROJECT_CHANGED", projectChangeListener);
    vm.runtime.on("PROJECT_LOADED", projectChangeListener);
    
    // Clean up listeners when window closes
    const originalOnClose = complexityWindow.onClose;
    complexityWindow.onClose = () => {
      if (originalOnClose) {
        originalOnClose();
      }
      vm.off("PROJECT_CHANGED", projectChangeListener);
      vm.runtime.off("PROJECT_LOADED", projectChangeListener);
    };
    
    complexityWindow.show();
  };

  const addLiveBlockCount = async () => {
    if (vm.editingTarget) {
      let handler = null;
      while (true) {
        const topBar = await addon.tab.waitForElement("[class^='menu-bar_main-menu']", {
          markAsSeen: true,
          reduxEvents: [
            "scratch-gui/mode/SET_PLAYER",
            "fontsLoaded/SET_FONTS_LOADED",
            "scratch-gui/locales/SELECT_LOCALE",
          ],
          reduxCondition: (state) => !state.scratchGui.mode.isPlayerOnly,
        });
        
        let display = topBar.appendChild(document.createElement("span"));
        addon.tab.displayNoneWhileDisabled(display);
        display.style.order = 1;
        display.style.cursor = 'pointer';
        display.style.padding = '4px 8px';
        display.style.borderRadius = '4px';
        display.style.transition = 'background-color 0.2s';
        display.style.marginLeft = '80px';
        display.style.marginRight = '10px';
        display.style.whiteSpace = 'nowrap';
        
        const updateDisplay = () => {
          const metrics = getProjectComplexity();
          // 暴露全局变量供其他组件（如 BlockCounter）读取
          window.__blockCountValue = metrics.blockCount;
          if (addon.settings.get('show_complexity_score')) {
            display.innerText = `${msg("blocks", { num: metrics.blockCount })} (${msg("complexity-short")}: ${metrics.complexityScore})`;
          } else {
            display.innerText = msg("blocks", { num: metrics.blockCount });
          }
        };
        
        updateDisplay();
        
        display.addEventListener('click', showComplexityDetails);
        display.addEventListener('mouseenter', () => {
          display.style.backgroundColor = 'var(--ui-black-transparent, rgba(0,0,0,0.1))';
        });
        display.addEventListener('mouseleave', () => {
          display.style.backgroundColor = 'transparent';
        });
        
        let debounce; // debouncing values because of the way 'PROJECT_CHANGED' works
        if (handler) {
          vm.off("PROJECT_CHANGED", handler);
          vm.runtime.off("PROJECT_LOADED", handler);
        }
        handler = async () => {
          clearTimeout(debounce);
          debounce = setTimeout(updateDisplay, 1000);
        };
        vm.on("PROJECT_CHANGED", handler);
        vm.runtime.on("PROJECT_LOADED", handler);
        
        // Add language change listener
        addon.tab.redux.addEventListener('statechanged', (e) => {
          const nextLocale = e.detail && e.detail.next && e.detail.next.locales && e.detail.next.locales.locale;
          const prevLocale = e.detail && e.detail.prev && e.detail.prev.locales && e.detail.prev.locales.locale;
          if (nextLocale && nextLocale !== prevLocale) {
            updateDisplay();
          }
        });
      }
    } else {
      let timeout = setTimeout(function () {
        addLiveBlockCount();
        clearTimeout(timeout);
      }, 1000);
    }
  };

  addLiveBlockCount();
}
