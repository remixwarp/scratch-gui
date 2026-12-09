/**
 * @fileoverview
 * Scratch (sb3) → OcbEditor 积木映射表 —— 唯一实现，四层：
 *   1. RENAME             Scratch opcode → OCB opcode（同名不写，走兜底）
 *   2. INPUT_RENAME       Scratch 输入名 → OCB 槽名
 *   3. FIELD_RENAME + MENU_INPUTS  field / 菜单输入 → OCB menus 键
 *   4. MENU_VALUE_RENAME  英文菜单值 → 中文下拉值
 *
 * 严格照抄《Scratch映射表.md》。兜底：同名 opcode 直接过；未映射 opcode
 * 不静默丢——保留 opcode 并记一条 warning（对应 OCB 的「未映射」灰块）。
 *
 * 本文件纯数据 / 纯函数，无 DOM / 无 VM 依赖。
 */

/* eslint-disable object-curly-spacing */

/** 层 1：opcode 重命名 */
export const RENAME = {
    event_whenflagclicked: 'event_when_run',
    control_if_else: 'control_if', // 特殊：SUBSTACK2 → substacks.SUB2
    motion_gotoxy: 'motion_set_xy',
    motion_setx: 'motion_set_x',
    motion_sety: 'motion_set_y',
    motion_changexby: 'motion_add_x',
    motion_changeyby: 'motion_add_y',
    motion_turnright: 'motion_turn_right',
    motion_turnleft: 'motion_turn_left',
    motion_xposition: 'motion_x',
    motion_yposition: 'motion_y',
    motion_pointindirection: 'motion_set_rotation', // 角度 -90
    looks_setsizeto: 'looks_set_size',
    looks_switchcostumeto: 'looks_switch_costume',
    sensing_mousex: 'sensing_mouse_x',
    sensing_mousey: 'sensing_mouse_y',
    sensing_mousedown: 'sensing_mouse_down',
    tw_getButtonIsDown: 'sensing_mouse_down',
    sensing_keypressed: 'sensing_key',
    sensing_current: 'sensing_current_time',
    sensing_resettimer: 'sensing_reset_timer',
    sensing_touchingobject: 'sensing_touching',
    sensing_touchingcolor: 'sensing_color',
    data_variable: 'data_var_get',
    data_setvariableto: 'data_set_var',
    data_changevariableby: 'data_change_var',
    data_addtolist: 'data_list_add',
    data_deletealloflist: 'data_list_clear',
    data_deleteoflist: 'data_list_delete',
    data_listcontainsitem: 'data_list_contains',
    data_itemoflist: 'data_list_item',
    data_itemnumoflist: 'data_list_indexof',
    data_insertatlist: 'data_list_insert',
    data_lengthoflist: 'data_list_length',
    data_replaceitemoflist: 'data_list_replace',
    data_listcontents: 'data_list_get',
    operator_equals: 'operator_eq',
    operator_join: 'string_join',
    operator_letter_of: 'string_letter',
    operator_length: 'string_length',
    operator_random: 'string_random',
    operator_mathop: 'operator_math',
    operator_contains: 'string_contains',
    pen_penDown: 'pen_pen_down',
    pen_penUp: 'pen_pen_up',
    pen_setPenColorToColor: 'pen_set_color',
    pen_setPenSizeTo: 'pen_set_size',
    pen_changePenSizeBy: 'pen_change_size',
    sound_play: 'audio_play',
    sound_playuntildone: 'audio_play', // 补 SEC=0
    sound_setvolumeto: 'audio_set_volume',
    sound_changevolumeby: 'audio_change_volume',
    sound_volume: 'audio_volume',
    sound_stopallsounds: 'audio_stop_all',
    sound_pauseall: 'audio_pause_all',
    sound_unpauseall: 'audio_resume_all',
    procedures_call: 'func_call',
    procedures_return: 'func_return',
    procedures_definition: 'func_define',
    argument_reporter_string_number: 'func_arg',
    argument_reporter_boolean: 'func_arg'
};

/** 层 2：输入槽重命名。键是 Scratch opcode。 */
export const INPUT_RENAME = {
    control_if: {CONDITION: 'COND'},
    control_repeat_until: {CONDITION: 'COND'},
    control_wait_until: {CONDITION: 'COND'},
    control_while: {CONDITION: 'COND'},
    control_wait: {DURATION: 'SEC'},
    motion_setx: {X: 'VALUE'},
    motion_sety: {Y: 'VALUE'},
    motion_changexby: {DX: 'VALUE'},
    motion_changeyby: {DY: 'VALUE'},
    motion_turnright: {DEGREES: 'DEG'},
    motion_turnleft: {DEGREES: 'DEG'},
    motion_pointindirection: {DEGREES: 'DEG'},
    operator_gt: {OPERAND1: 'A', OPERAND2: 'B'},
    operator_lt: {OPERAND1: 'A', OPERAND2: 'B'},
    operator_equals: {OPERAND1: 'A', OPERAND2: 'B'},
    operator_and: {OPERAND1: 'A', OPERAND2: 'B'},
    operator_or: {OPERAND1: 'A', OPERAND2: 'B'},
    operator_not: {OPERAND: 'A'},
    operator_add: {NUM1: 'A', NUM2: 'B'},
    operator_subtract: {NUM1: 'A', NUM2: 'B'},
    operator_multiply: {NUM1: 'A', NUM2: 'B'},
    operator_divide: {NUM1: 'A', NUM2: 'B'},
    operator_mod: {NUM1: 'A', NUM2: 'B'},
    operator_mathop: {NUM: 'A'},
    operator_join: {STRING1: 'A', STRING2: 'B'},
    operator_letter_of: {STRING: 'TEXT', LETTER: 'I'},
    operator_length: {STRING: 'TEXT'},
    data_deleteoflist: {INDEX: 'IDX'},
    data_itemoflist: {INDEX: 'IDX'},
    data_insertatlist: {INDEX: 'IDX'},
    data_replaceitemoflist: {INDEX: 'IDX'},
    sound_setvolumeto: {VOLUME: 'VOL'},
    sound_changevolumeby: {VOLUME: 'VOL'},
    sound_play: {SOUND_MENU: 'ADDR'},
    sound_playuntildone: {SOUND_MENU: 'ADDR'},
    tw_getButtonIsDown: {MOUSE_BUTTON: 'BUTTON'}
};

/** 层 3a：field 名重命名 */
export const FIELD_RENAME = {
    VARIABLE: 'NAME',
    LIST: 'NAME',
    OPERATOR: 'FUNC',
    VALUE: 'NAME',
    CURRENTMENU: 'WHAT'
};

/** 层 3b：输入其实是下拉 → OCB menus 键。键是 Scratch opcode。 */
export const MENU_INPUTS = {
    sensing_touchingobject: {TOUCHINGOBJECTMENU: 'WHAT'},
    sensing_keypressed: {KEY_OPTION: 'KEY'},
    sensing_distanceto: {DISTANCETOMENU: 'DISTANCETOMENU'},
    motion_goto: {TO: 'TO'},
    motion_glideto: {TO: 'TO'},
    motion_pointtowards: {TOWARDS: 'TOWARDS'},
    looks_switchcostumeto: {COSTUME: 'COSTUME'},
    control_create_clone_of: {CLONE_OPTION: 'CLONE_OPTION'}
};

/** 层 4：菜单值翻译。键是 OCB 菜单键。 */
export const MENU_VALUE_RENAME = {
    KEY_OPTION: {
        'space': '空格', 'up arrow': '上箭头', 'down arrow': '下箭头',
        'left arrow': '左箭头', 'right arrow': '右箭头', 'enter': '回车'
    },
    KEY: {
        'space': '空格', 'up arrow': '上箭头', 'down arrow': '下箭头',
        'left arrow': '左箭头', 'right arrow': '右箭头', 'enter': '回车'
    },
    FUNC: {
        'abs': '绝对值', 'round': '四舍五入', 'ceiling': '向上取整',
        'floor': '向下取整', 'sqrt': '平方根'
    },
    PROPERTY: {
        'x position': 'x 坐标', 'y position': 'y 坐标', 'direction': '方向',
        'costume #': '造型编号', 'size': '大小', 'volume': '音量'
    },
    WHAT: {
        'mouse-pointer': '鼠标指针', 'edge': '屏幕边缘',
        'YEAR': '年', 'MONTH': '月', 'DATE': '日', 'DAYOFWEEK': '星期',
        'HOUR': '时', 'MINUTE': '分', 'SECOND': '秒'
    },
    TO: {'_random_': '随机位置', '_mouse_': '鼠标指针'},
    TOWARDS: {'_mouse_': '鼠标指针'},
    DISTANCETOMENU: {'_mouse_': '鼠标指针'},
    CLONE_OPTION: {'_myself_': '自己'},
    WHENGREATERTHAN: {'LOUDNESS': '响度', 'TIMER': '计时器'},
    // TurboWarp「按下 [左键/中键/右键]?」的按钮值：官方正向把数字 '0'/'1'/'2'
    // 翻成中文存进 menus.BUTTON（见官方 convert-core.js 的 applyProcedures），
    // 逆向必须能翻回数字，否则 sb3 的 tw_menu_mouseButton 下拉拿到中文值变空。
    BUTTON: {'0': '左键', '1': '中键', '2': '右键'}
};

/** 数组下标输入值（last/random/all） */
export const LIST_INDEX_VALUE = {'last': '最后', 'random': '随机', 'all': '全部'};

/** 反向表（由正向表生成，O(1)） */
const invert = obj => {
    const out = {};
    for (const k of Object.keys(obj)) out[obj[k]] = k;
    return out;
};
export const RENAME_REV = invert(RENAME);
export const FIELD_RENAME_REV = invert(FIELD_RENAME);
const menuValueRev = {};
for (const key of Object.keys(MENU_VALUE_RENAME)) {
    menuValueRev[key] = invert(MENU_VALUE_RENAME[key]);
}
const listIndexRev = invert(LIST_INDEX_VALUE);

/**
 * opcode 映射（未命中保留原名，返回是否命中）
 * @param {string} scratchOpcode
 * @returns {{opcode: string, unmapped: boolean}}
 */
export const mapOpcode = scratchOpcode => ({
    opcode: RENAME[scratchOpcode] || scratchOpcode,
    unmapped: !RENAME[scratchOpcode] && !isKnownSameNameOpcode(scratchOpcode)
});

/**
 * 同名直通 opcode 清单（来自映射表「同名直接过」小节）。
 * 仅用于 warning 判定，不影响转换（未列出的也照原样保留）。
 * @param {string} opcode
 * @returns {boolean}
 */
export const isKnownSameNameOpcode = opcode => SAME_NAME_OPCODES.has(opcode);
const SAME_NAME_OPCODES = new Set([
    'motion_movesteps', 'control_repeat', 'control_wait', 'control_forever',
    'control_if', 'control_stop', 'operator_add', 'operator_subtract',
    'operator_multiply', 'operator_divide', 'operator_mod', 'operator_gt',
    'operator_lt', 'operator_and', 'operator_or', 'operator_not', 'sensing_timer',
    'event_whenflagclicked', 'event_whenkeypressed', 'event_whenthisspriteclicked',
    'event_whenbroadcastreceived', 'event_broadcast', 'event_broadcastandwait',
    'data_hidevariable', 'data_showvariable', 'data_hidelist', 'data_showlist',
    'looks_show', 'looks_hide', 'looks_changeeffectby', 'looks_seteffectto',
    'looks_cleargraphiceffects', 'looks_gotofrontback', 'looks_goforwardbackwardlayers',
    'motion_ifonedgebounce', 'motion_setrotationstyle', 'motion_pointtowards',
    'motion_goto', 'motion_glideto', 'sensing_distanceto', 'sensing_of',
    'sensing_touchingobjectmenu', 'sensing_coloristouchingcolor', 'sensing_keypressed',
    'pen_clear', 'pen_stamp', 'procedures_definition', 'procedures_call',
    'argument_reporter_string_number', 'argument_reporter_boolean',
    'control_create_clone_of', 'control_delete_this_clone', 'control_start_as_clone'
]);

/**
 * 把 sb3 block 的 field 值翻译成中文下拉值（按 OCB 菜单键）。
 * @param {string} menuKey OCB 菜单键
 * @param {*} value 原始值
 * @returns {*} 翻译后的值
 */
export const translateMenuValue = (menuKey, value) => {
    const table = menuKey === 'NAME' ? null : MENU_VALUE_RENAME[menuKey];
    if (table && Object.prototype.hasOwnProperty.call(table, value)) return table[value];
    if (menuKey === 'IDX' && Object.prototype.hasOwnProperty.call(LIST_INDEX_VALUE, value)) {
        return LIST_INDEX_VALUE[value];
    }
    return value;
};

/**
 * 反向翻译菜单值（中文 → 英文），用于 OCB → sb3 逆映射。
 * @param {string} menuKey OCB 菜单键
 * @param {*} value 值
 * @returns {*}
 */
export const untranslateMenuValue = (menuKey, value) => {
    const table = menuKey === 'NAME' ? null : menuValueRev[menuKey];
    if (table && Object.prototype.hasOwnProperty.call(table, value)) return table[value];
    if (menuKey === 'IDX' && Object.prototype.hasOwnProperty.call(listIndexRev, value)) {
        return listIndexRev[value];
    }
    return value;
};
