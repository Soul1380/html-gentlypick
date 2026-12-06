"""
title: 轻摘网页配图
version: 1.5.1
"""

from urllib.parse import quote, urlsplit, urlunsplit

import httpx
from pydantic import BaseModel, Field


class Tools:
    class Valves(BaseModel):
        endpoint: str = "http://192.168.29.1:11436/extract-page-images"
        token: str = Field(default="", description="轻摘顶部设置中配置的接入令牌")

    def __init__(self):
        self.valves = self.Valves()

    async def extract_page_images(self, url: str, max_images: int = 5) -> dict:
        """提取指定文章正文配图。按主题找文章时，先用 Yandex 搜索，再传入文章链接。

        在最终回答中使用返回的 display_markdown 显示图片、原图链接和来源文章。
        链接和图片地址须使用工具返回的值。列表为空时说明没有找到正文配图。

        :param url: 来源文章的公开 HTTP(S) URL。
        :param max_images: 最多返回几张图片，范围 1 至 20。
        """
        if not self.valves.token:
            return {"error": "管理员尚未配置轻摘接入令牌。"}
        try:
            async with httpx.AsyncClient(timeout=25, trust_env=False) as client:
                response = await client.post(
                    self.valves.endpoint,
                    headers={"Authorization": f"Bearer {self.valves.token}"},
                    json={"url": url, "max_images": max_images},
                )
        except httpx.RequestError:
            return {"error": "连接轻摘失败，请检查 Windows 接入状态与容器网络。"}
        try:
            result = response.json()
        except ValueError:
            return {"error": f"轻摘返回了无法读取的响应（HTTP {response.status_code}）。"}
        if not response.is_success:
            return {"error": result.get("error", "网页读取失败"), "status": response.status_code}
        source = quote(result["source_url"], safe=":/?&=%#@+;,$!~*-._")
        lines = []
        for index, image in enumerate(result["images"], 1):
            address = quote(image["url"], safe=":/?&=%#@+;,$!~*-._")
            lines.append(f"![正文配图 {index}](<{address}>) [原图](<{address}>)")
        if not lines:
            lines.append("轻摘没有找到正文配图。")
        lines.append(f"[来源文章](<{source}>)")
        result["display_markdown"] = "\n\n".join(lines)
        return result

    async def create_image_task(
        self, url: str, max_images: int = 5, mode: str | None = None,
        max_details: int | None = None, scroll_rounds: int = 1, query: str = "",
    ) -> dict:
        """提交轻摘图片任务。只告知任务 ID 和提交提示，无需轮询。

        :param url: 公开图片页面或搜索来源。Adobe Stock 可用 https://stock.adobe.com/，已有搜索结果链接也可直接传入。
        百度图片请用 https://image.baidu.com/ 并传 query，或直接传带 word 的图片结果页。

        :param max_images: 兼容参数，未填 max_details 时使用，范围 1 至 20。
        :param mode: url 为指定页面，search 为指定网站按主题搜索。Adobe Stock 提供 query 时可省略。
        :param max_details: 最多打开的详情页数，范围 1 至 100。列表直采时为图片数量上限。
        :param scroll_rounds: 列表滚动次数，范围 0 至 10。
        :param query: search 模式必填的搜索主题，url 模式留空。
        """
        payload = {
            "url": url, "max_images": max_images,
            "scroll_rounds": scroll_rounds, "query": query,
        }
        if mode is not None:
            payload["mode"] = mode
        if max_details is not None:
            payload["max_details"] = max_details
        return await self._submit_task("/create-image-task", payload)

    async def create_video_task(
        self, url: str, mode: str = "url", max_videos: int = 1,
        height: int = 1080, query: str = "",
    ) -> dict:
        """提交视频摘录并下载。单文件大小上限默认为 6 GB。

        :param url: 公开的视频播放页、视频列表页或搜索来源网址。
        :param mode: url 为指定网址采集，search 为按主题搜索。
        :param max_videos: 最多采集的视频数，范围 1 至 30。
        :param height: 最高下载清晰度，允许 360、480、720、1080。
        :param query: search 模式下的搜索主题，url 模式留空。
        """
        return await self._submit_task("/create-video-task", {
            "url": url, "mode": mode, "max_videos": max_videos,
            "height": height, "query": query,
        })

    async def _submit_task(self, route: str, payload: dict) -> dict:
        if not self.valves.token:
            return {"error": "管理员尚未配置轻摘接入令牌。"}
        endpoint = urlsplit(self.valves.endpoint)
        target = urlunsplit((endpoint.scheme, endpoint.netloc, route, "", ""))
        try:
            async with httpx.AsyncClient(timeout=12, trust_env=False) as client:
                response = await client.post(
                    target,
                    headers={"Authorization": f"Bearer {self.valves.token}"},
                    json=payload,
                )
            result = response.json()
        except (httpx.RequestError, ValueError):
            return {"error": "无法确认任务是否提交，请在轻摘任务列表中查看。"}
        if response.status_code != 202:
            return {"error": result.get("error", "提交任务失败")}
        return {"task_id": result["task_id"], "message": result["message"]}
