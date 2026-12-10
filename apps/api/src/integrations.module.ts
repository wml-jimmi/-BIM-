import { Controller, Get, Injectable, Module, NotFoundException, Param } from '@nestjs/common';
import { Database, DatabaseModule } from './database.module';

const fixtures = {
  bim: {
    title: 'BIM 模型转换',
    sample: { areaCode: 'SOUTH-A01', modelCode: 'SOUTH-MODEL', version: 2, status: 'fixture-ready', componentCodes: ['GL-01', 'M-01', 'BR-01'] },
  },
  construction: {
    title: '施工进度',
    sample: { areaCode: 'SOUTH-A01', componentCode: 'M-01', progressPercent: 35 },
  },
  procurement: {
    title: '采购与仓储',
    sample: { orderCode: 'PO-DEMO-01', batchCode: 'B01', materialCode: 'MAT-GLASS', received: '48.000', unit: '块' },
  },
} as const;

type IntegrationKind = keyof typeof fixtures;
const kinds = Object.keys(fixtures) as IntegrationKind[];

interface IntegrationAdapter {
  getPreview(kind: IntegrationKind): Promise<{ kind: IntegrationKind; mode: 'mock' | 'external'; sample: unknown }>;
}

@Injectable()
class LocalSampleAdapter implements IntegrationAdapter {
  async getPreview(kind: IntegrationKind) {
    return { kind, mode: 'mock' as const, sample: fixtures[kind].sample };
  }
}

@Controller('integrations')
class IntegrationsController {
  constructor(private readonly database: Database, private readonly adapter: LocalSampleAdapter) {}

  @Get()
  list() {
    return kinds.map((kind) => ({ kind, title: fixtures[kind].title, mode: 'mock' as const }));
  }

  @Get(':kind/preview/:projectCode')
  async preview(@Param('kind') kind: string, @Param('projectCode') projectCode: string) {
    if (!kinds.includes(kind as IntegrationKind) || projectCode !== 'CW-DEMO-01') {
      throw new NotFoundException('该项目或来源没有本地样例');
    }
    const project = await this.database.project.findUnique({ where: { code: projectCode }, select: { code: true } });
    if (!project) throw new NotFoundException('请先导入演示项目');
    return this.adapter.getPreview(kind as IntegrationKind);
  }
}

@Module({ imports: [DatabaseModule], controllers: [IntegrationsController], providers: [LocalSampleAdapter] })
export class IntegrationsModule {}
