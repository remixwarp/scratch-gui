/**
 * 轻量 VM 桩：让从 Bilup/scratch-gui 移植过来的 SoundEditor 容器
 * 在不依赖完整 scratch-vm 的情况下工作。真正的音频写回走 onExportWav，
 * 这里的 updateSoundBuffer 仅作兜底；getSoundBuffer/renameSound 供混音等次要功能使用。
 */
export default class VMStub {
    constructor () {
        this.editingTarget = {
            id: 'bilup-standalone',
            sprite: {
                sounds: []
            }
        };
        this._buffers = [];
        this.onBufferUpdate = null;
    }

    getSoundBuffer (index) {
        return this._buffers[index] || null;
    }

    setSoundBuffer (index, buffer) {
        this._buffers[index] = buffer;
    }

    updateSoundBuffer (index, buffer, wav) {
        this._buffers[index] = buffer;
        if (typeof this.onBufferUpdate === 'function') {
            this.onBufferUpdate(wav);
        }
    }

    renameSound (index, name) {
        const sound = this.editingTarget.sprite.sounds[index];
        if (sound) sound.name = name;
    }
}
