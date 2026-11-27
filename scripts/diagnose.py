import importlib.util
import platform
import shutil
import subprocess
import sys

print(f"Windows/plataforma: {platform.platform()}")
print(f"Python: {sys.version.split()[0]} ({platform.machine()})")
for name in ("node", "npm", "nvidia-smi", "nvcc", "ffmpeg", "tesseract", "ollama"):
    print(f"{name}: {shutil.which(name) or 'fora do PATH'}", flush=True)

if executable := shutil.which("nvidia-smi"):
    subprocess.run([executable, "--query-gpu=name,driver_version,memory.total,compute_cap",
                    "--format=csv"], timeout=10, check=False)

if not importlib.util.find_spec("torch"):
    print("PyTorch ausente neste Python. Piper CPU não depende dele.")
else:
    import torch

    print(f"PyTorch {torch.__version__}, wheel CUDA {torch.version.cuda}")
    if not torch.cuda.is_available():
        print("CUDA indisponível no PyTorch.")
    for index in range(torch.cuda.device_count()):
        print(torch.cuda.get_device_name(index), torch.cuda.get_device_capability(index), torch.cuda.get_arch_list())
        device = f"cuda:{index}"
        result = torch.ones((128, 128), device=device) @ torch.ones((128, 128), device=device)
        torch.cuda.synchronize(index)
        assert result[0, 0].item() == 128
        print("Operação CUDA validada neste dispositivo.")
