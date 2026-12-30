import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { t } from '@lingui/core/macro';
import type { SavePersonaInput } from '@shared/schemas/personas';
import { App } from 'antd';
import { useEffect } from 'react';
import { useIpc } from '@/hooks/useIpc';
import { subscribeIpc } from '@/lib/ipc';

export function usePersonas() {
  const { message } = App.useApp();

  const {
    data: personas,
    error,
    loading: isListing,
    run: fetchPersonasRun,
    mutate: setPersonas,
  } = useIpc(IPC_CHANNELS.PERSONAS_LIST, {
    onError: (err) => {
      const detail = err.message;
      message.error(t`读取翻译角色失败: ${detail}`);
    },
  });

  useEffect(() => {
    fetchPersonasRun();
  }, [fetchPersonasRun]);

  // 主进程每次写入（save / delete / setDefault）都会广播最新全量列表，
  // 直接用 payload 回填，不再为同一份数据再发一次 list 往返
  useEffect(() => {
    const unbind = subscribeIpc(IPC_CHANNELS.PERSONAS_EVENT_CHANGED, (next) => {
      setPersonas(next);
    });
    return () => {
      unbind();
    };
  }, [setPersonas]);

  const { runAsync: saveAsync, loading: isSaving } = useIpc(IPC_CHANNELS.PERSONAS_SAVE, {
    onSuccess: () => {
      message.success(t`角色已保存`);
    },
    onError: (err) => {
      const detail = err.message;
      message.error(t`保存角色失败: ${detail}`);
    },
  });

  const { runAsync: deleteAsync, loading: isDeleting } = useIpc(IPC_CHANNELS.PERSONAS_DELETE, {
    onSuccess: () => {
      message.success(t`角色已删除`);
    },
    onError: (err) => {
      const detail = err.message;
      message.error(t`删除角色失败: ${detail}`);
    },
  });

  const { runAsync: setDefaultAsync, loading: isSettingDefault } = useIpc(
    IPC_CHANNELS.PERSONAS_SET_DEFAULT,
    {
      onSuccess: () => {
        message.success(t`默认角色已更新`);
      },
      onError: (err) => {
        const detail = err.message;
        message.error(t`设置默认角色失败: ${detail}`);
      },
    },
  );

  const handleSavePersona = async (input: SavePersonaInput): Promise<boolean> => {
    try {
      await saveAsync(input);
      return true;
    } catch {
      return false;
    }
  };

  const handleDeletePersona = async (id: string) => {
    try {
      await deleteAsync({ id });
    } catch {
      // 已在 onError 提示
    }
  };

  const handleSetDefaultPersona = async (id: string) => {
    try {
      await setDefaultAsync({ id });
    } catch {
      // 已在 onError 提示
    }
  };

  return {
    personas: personas ?? null,
    error,
    isLoading: isListing || isSaving || isDeleting || isSettingDefault,
    handleSavePersona,
    handleDeletePersona,
    handleSetDefaultPersona,
  };
}
