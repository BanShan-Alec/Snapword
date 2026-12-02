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
    loading: isListing,
    run: fetchPersonasRun,
    refresh: refreshPersonas,
  } = useIpc('personas.list', {
    onError: (err) => {
      const detail = err.message;
      message.error(t`读取翻译角色失败: ${detail}`);
    },
  });

  useEffect(() => {
    fetchPersonasRun();
  }, [fetchPersonasRun]);

  useEffect(() => {
    const unbind = subscribeIpc('personas.onChanged', () => {
      fetchPersonasRun();
    });
    return () => {
      unbind();
    };
  }, [fetchPersonasRun]);

  const { runAsync: saveAsync, loading: isSaving } = useIpc('personas.save', {
    onSuccess: () => {
      message.success(t`角色已保存`);
    },
    onError: (err) => {
      const detail = err.message;
      message.error(t`保存角色失败: ${detail}`);
    },
  });

  const { runAsync: deleteAsync, loading: isDeleting } = useIpc('personas.delete', {
    onSuccess: () => {
      message.success(t`角色已删除`);
    },
    onError: (err) => {
      const detail = err.message;
      message.error(t`删除角色失败: ${detail}`);
    },
  });

  const { runAsync: setDefaultAsync, loading: isSettingDefault } = useIpc('personas.setDefault', {
    onSuccess: () => {
      message.success(t`默认角色已更新`);
    },
    onError: (err) => {
      const detail = err.message;
      message.error(t`设置默认角色失败: ${detail}`);
    },
  });

  const handleSavePersona = async (input: SavePersonaInput): Promise<boolean> => {
    try {
      await saveAsync(input);
      await refreshPersonas();
      return true;
    } catch {
      return false;
    }
  };

  const handleDeletePersona = async (id: string) => {
    try {
      await deleteAsync({ id });
      await refreshPersonas();
    } catch {
      // 已在 onError 提示
    }
  };

  const handleSetDefaultPersona = async (id: string) => {
    try {
      await setDefaultAsync({ id });
      await refreshPersonas();
    } catch {
      // 已在 onError 提示
    }
  };

  return {
    personas: personas ?? [],
    isLoading: isListing || isSaving || isDeleting || isSettingDefault,
    handleSavePersona,
    handleDeletePersona,
    handleSetDefaultPersona,
  };
}
