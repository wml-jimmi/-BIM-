import { Body, Controller, Delete, ForbiddenException, Get, Module, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { Actor, can, canPage, hasDesignAssignment, log, projectCodes, type User } from './access';
import { Database, DatabaseModule } from './database.module';
import { projectOverview } from './project-overview';

import { fields, validCode, validName, writeError } from './record-input';
import { optionalDesignText } from './design-scope';
function location(body: Record<string,unknown>) {
  return { building: body.building === undefined ? undefined : optionalDesignText(body.building,'楼栋',80),
    facade: body.facade === undefined ? undefined : optionalDesignText(body.facade,'立面',80) };
}

function seesArea(user: User, project: string, area: string) {
  return user.admin || hasDesignAssignment(user,project,area) || user.grants.some((grant) => grant.project.code === project && (!grant.area || grant.area.code === area));
}

@Controller('projects')
class ProjectsController {
  constructor(private readonly database: Database) {}

  @Get()
  async list(@Actor() user: User) {
    const rows = await this.database.project.findMany({
      where: { deletedAt: null, ...(user.admin ? {} : { code: { in: [...new Set([...projectCodes(user),...user.assignedDesignTasks.map(task=>task.area.project.code)])] } }) },
      orderBy: { code: 'asc' },
      select: { code: true, name: true, areas: { select: { code: true } }, _count: { select: { batches: true } } },
    });
    return rows.map(({ areas, _count, code, name }) => ({
      code, name, _count: {
        areas: areas.filter((area) => seesArea(user, code, area.code)).length,
        batches: can(user, 'materials.read', code) ? _count.batches : 0,
      },
    }));
  }


  @Get('deleted')
  async deletedProjects(@Actor() user: User) {
    if (!user.admin) throw new ForbiddenException('仅平台管理员可管理已删除项目。');
    return this.database.project.findMany({
      where: { deletedAt: { not: null } },
      orderBy: { deletedAt: 'desc' },
      select: { code: true, name: true, deletedAt: true, _count: { select: { areas: true, batches: true } } },
    });
  }

  @Delete(':code')
  async removeProject(@Actor() user: User, @Param('code') code: string) {
    return this.setDeleted(user, code, true);
  }

  @Patch(':code/restore')
  async restoreProject(@Actor() user: User, @Param('code') code: string) {
    return this.setDeleted(user, code, false);
  }

  private async setDeleted(user: User, code: string, deleted: boolean) {
    if (!user.admin) throw new ForbiddenException('仅平台管理员可删除或恢复项目。');
    return this.database.$transaction(async (tx) => {
      const result = await tx.project.updateMany({
        where: { code, deletedAt: deleted ? null : { not: null } },
        data: { deletedAt: deleted ? new Date() : null },
      });
      if (result.count) await log(tx, user, deleted ? '删除项目' : '恢复项目', code);
      const project = await tx.project.findUnique({ where: { code }, select: { code: true, name: true, deletedAt: true } });
      if (!project) throw new NotFoundException('项目不存在。');
      return project;
    });
  }

  @Post()
  async createProject(@Body() value: unknown) {
    const body = fields(value);
    const code = validCode(body.code, '项目编码');
    const name = validName(body.name, '项目名称');
    try {
      return await this.database.project.create({ data: { code, name }, select: { code: true, name: true } });
    } catch (error) {
      writeError(error, '项目编码已存在。', '项目不存在。');
    }
  }

  @Patch(':code')
  async renameProject(@Param('code') code: string, @Body() value: unknown) {
    const name = validName(fields(value).name, '项目名称');
    try {
      return await this.database.project.update({ where: { code, deletedAt: null }, data: { name }, select: { code: true, name: true } });
    } catch (error) {
      writeError(error, '项目编码已存在。', '项目不存在。');
    }
  }

  @Post(':code/areas')
  async createArea(@Param('code') projectCode: string, @Body() value: unknown) {
    const body = fields(value);
    const code = validCode(body.code, '区域编码');
    const name = validName(body.name, '区域名称');
    try {
      return await this.database.area.create({
        data: { code, name, ...location(body), project: { connect: { code: projectCode, deletedAt: null } } },
        select: { code: true, name: true, building: true, facade: true },
      });
    } catch (error) {
      writeError(error, '该项目中已有相同的区域编码。', '项目不存在。');
    }
  }

  @Patch(':code/areas/:areaCode')
  async renameArea(@Param('code') projectCode: string, @Param('areaCode') code: string, @Body() value: unknown) {
    const body = fields(value);
    const name = validName(body.name, '区域名称');
    const project = await this.database.project.findUnique({ where: { code: projectCode, deletedAt: null }, select: { id: true } });
    if (!project) throw new NotFoundException('项目不存在。');
    try {
      return await this.database.area.update({
        where: { projectId_code: { projectId: project.id, code } },
        data: { name, ...location(body) },
        select: { code: true, name: true, building: true, facade: true },
      });
    } catch (error) {
      writeError(error, '该项目中已有相同的区域编码。', '该项目中找不到此区域。');
    }
  }

  @Get(':code/areas')
  async areaList(@Actor() user: User, @Param('code') code: string) {
    const project = await this.database.project.findUnique({
      where: { code, deletedAt: null },
      select: { areas: { select: { code: true, name: true, building: true, facade: true }, orderBy: { code: 'asc' } } },
    });
    if (!project) throw new NotFoundException('项目不存在');
    return project.areas.filter((area) => seesArea(user, code, area.code));
  }

  @Get(':code')
  async workspace(@Actor() user: User, @Param('code') code: string) {
    const project = await this.database.project.findUnique({
      where: { code, deletedAt: null },
      select: {
        code: true, name: true,
        areas: {
          orderBy: { code: 'asc' },
          select: {
            id: true, code: true, name: true, building: true, facade: true,
            _count: { select: { models: true, tasks: true, rvtImports: true } },
            deliverables: {
              orderBy: [{ code: 'asc' }, { version: 'desc' }],
              select: {
                code: true, title: true, version: true, status: true,
                models: { select: { modelVersion: { select: {
                  modelCode: true, name: true, version: true,
                  components: { orderBy: { code: 'asc' }, select: { code: true, name: true } },
                } } } },
              },
            },
          },
        },
        batches: {
          orderBy: [{ code: 'asc' }, { materialId: 'asc' }],
          select: { code: true, received: true, material: { select: { code: true, name: true, unit: true } } },
        },
      },
    });
    if (!project) throw new NotFoundException('项目不存在');
    const visibleAreas = project.areas.filter(entry => seesArea(user,code,entry.code));
    return {
      code: project.code, name: project.name,
      batches: can(user, 'materials.read', code) ? project.batches : [],
      overview: await projectOverview(this.database,user,code,visibleAreas),
      areas: visibleAreas.map(({ id: _id, ...entry }) => {
        const at = entry.code;
        const design = (pages: string[]) => canPage(user,'design.read',code,at,pages);
        const seeDesign = design(['workflow/records','workflow/tasks','workflow/progress','workflow/submission','workflow/history']);
        const seeReview = design(['workflow/reviews']);
        const seeBim = canPage(user,'bim.read',code,at,['bim/records','bim/models','bim/viewer','bim/versions','bim/components','bim/convert','bim/export']);
        const seePublished = design(['workflow/release'])
          || canPage(user,'site.read',code,at,['construction/model','construction/progress','construction/issues','construction/records'])
          || canPage(user,'field.read',code,at,['mobile/home','mobile/files','mobile/progress','mobile/feedback','mobile/records'])
          || canPage(user,'materials.read',code,at,['materials/records','materials/quantities','materials/purchases','materials/stock','materials/trace']);
        return {
          ...entry,
          _count: { models: seeBim ? entry._count.models : 0, tasks: seeDesign ? entry._count.tasks : 0, rvtImports: seeBim ? entry._count.rvtImports : 0 },
          deliverables: entry.deliverables.filter(({status}) => seeDesign || (seeReview && ['IN_REVIEW','APPROVED','REJECTED'].includes(status))
            || (seePublished && status === 'PUBLISHED')),
        };
      }),
    };
  }
}

@Module({ imports: [DatabaseModule], controllers: [ProjectsController] })
export class ProjectsModule {}
